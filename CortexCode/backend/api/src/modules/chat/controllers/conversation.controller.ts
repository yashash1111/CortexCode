import { Request, Response } from 'express';
import { ConversationService } from '../services/conversation.service';
import { initSseStreamSession, nextGeneratorStep } from '../services/sseStream';
import { getAIConfig } from '../../ai/services/aiConfig';
import { AIGateway, GatewayMessage, persistUsageLog } from '../../ai/services/aiGateway';
import { AIService } from '../../ai/services/aiService';
import { normalizeChatMode } from '../../ai/services/modePrompts';
import { redactSecrets } from '../../ai/services/secretRedactor';
import { classifyImageIntent } from '../../ai/services/imageIntent';
import { ImageGenerationService } from '../../ai/services/imageGeneration.service';
import { MemoryService } from '../../ai/services/memory.service';
import { HybridRagService } from '../../ai/services/hybridRag.service';
import { AIOrchestratorService } from '../../ai/services/aiOrchestrator.service';
import { emitRealtimeEvent, emitSharedConversationStream } from '../../realtime/socket.service';

export class ConversationController {
  static async list(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const search = req.query.q as string | undefined;
      const grouped = await ConversationService.listConversations(userId, search);
      res.json({ success: true, data: grouped });
    } catch (err: any) {
      res.status(err?.status || 500).json({ success: false, error: { message: redactSecrets(err?.message || 'Failed to list conversations') } });
    }
  }

  static async create(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const { title, model } = req.body;
      const conv = await ConversationService.createConversation(userId, title, model);
      res.status(201).json({ success: true, data: conv });
    } catch (err: any) {
      res.status(err?.status || 500).json({ success: false, error: { message: redactSecrets(err?.message || 'Failed to create conversation') } });
    }
  }

  static async get(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const conv = await ConversationService.getConversation(userId, req.params.id);
      if (!conv) {
        return res.status(404).json({ success: false, error: { message: 'Conversation not found' } });
      }
      res.json({ success: true, data: conv });
    } catch (err: any) {
      res.status(err?.status || 500).json({ success: false, error: { message: redactSecrets(err?.message || 'Failed to get conversation') } });
    }
  }

  static async update(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const conv = await ConversationService.updateConversation(userId, req.params.id, req.body);
      if (!conv) {
        return res.status(404).json({ success: false, error: { message: 'Conversation not found' } });
      }
      res.json({ success: true, data: conv });
    } catch (err: any) {
      res.status(err?.status || 500).json({ success: false, error: { message: redactSecrets(err?.message || 'Failed to update conversation') } });
    }
  }

  static async delete(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const deleted = await ConversationService.deleteConversation(userId, req.params.id);
      if (!deleted) {
        return res.status(404).json({ success: false, error: { message: 'Conversation not found' } });
      }
      res.json({ success: true, data: { message: 'Conversation deleted' } });
    } catch (err: any) {
      res.status(err?.status || 500).json({ success: false, error: { message: redactSecrets(err?.message || 'Failed to delete conversation') } });
    }
  }

  static async clearAll(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const count = await ConversationService.clearUserConversations(userId);
      res.json({ success: true, data: { deletedCount: count } });
    } catch (err: any) {
      res.status(err?.status || 500).json({ success: false, error: { message: redactSecrets(err?.message || 'Failed to clear conversations') } });
    }
  }

  static async sendMessage(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const { id } = req.params;
      const { content, attachments, mode } = req.body;
      if (!content || typeof content !== 'string' || !content.trim()) {
        return res.status(400).json({ success: false, error: { message: 'Message content required' } });
      }

      const result = await ConversationService.addMessage(userId, id, 'user', content, attachments, mode || 'chat');
      res.json({ success: true, data: result });
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 500;
      res.status(status).json({
        success: false,
        error: { message: redactSecrets(err?.message || 'Failed to send message') },
      });
    }
  }

  static async streamMessage(req: Request, res: Response) {
    const fallbackRequestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const userId = req.user!.userId;
    const { id } = req.params;
    const { content, attachments, mode = 'chat', model, provider, feature, requestId: clientRequestId } = req.body || {};
    const resolvedRequestId =
      typeof clientRequestId === 'string' && clientRequestId.trim() ? clientRequestId.trim() : fallbackRequestId;

    if (!content || typeof content !== 'string' || !content.trim()) {
      return res.status(400).json({ success: false, error: { message: 'Message content required' } });
    }

    const activeMode = normalizeChatMode(mode);
    const aiCfg = getAIConfig();
    const session = initSseStreamSession(req, res, {
      requestId: resolvedRequestId,
      overallTimeoutMs: aiCfg.streamOverallTimeoutMs,
      heartbeatIntervalMs: 15_000,
    });

    let fullText = '';
    let gen: ReturnType<typeof AIGateway.stream> | null = null;
    let finalMeta: {
      provider?: string;
      model?: string;
      inputTokens?: number;
      outputTokens?: number;
      totalTokens?: number;
    } = {};

    try {
      session.writeEvent('activity', { stage: 'saving', detail: 'Saving message & loading context...' });

      const ctx = await ConversationService.saveUserMessageAndLoadContext({
        userId,
        convId: id,
        content,
        mode: activeMode,
        attachments,
      });

      session.writeEvent('message_start', {
        requestId: resolvedRequestId,
        conversationId: ctx.conversation.id,
        userMessageId: ctx.userMessage.id,
        mode: activeMode,
        title: ctx.conversation.title,
      });

      if (session.isDisconnected()) {
        session.end();
        return;
      }

      const imageIntent = classifyImageIntent(content);

      if (imageIntent === 'image_search') {
        session.writeEvent('activity', { stage: 'image_search', detail: 'Searching image sources...' });
        const found = await ImageGenerationService.searchImages(content);
        const attachmentsPayload = found.map((img, i) => ({
          id: `search-img-${Date.now()}-${i}`,
          type: 'image',
          name: img.title,
          mimeType: 'image/jpeg',
          size: 0,
          preview: img.thumbUrl,
          fullUrl: img.url,
          sourceUrl: img.sourceUrl,
          isGeneratedImage: true,
        }));
        const summaryText =
          found.length > 0
            ? `Found ${found.length} images matching your request:`
            : 'No matching public images were found for that query.';
        session.writeEvent('token', { content: summaryText });
        const savedAi = await ConversationService.saveAssistantMessage({
          conversationId: ctx.conversation.id,
          userId,
          content: summaryText,
          mode: activeMode,
          provider: 'wikimedia',
          model: 'commons-search',
          attachments: attachmentsPayload,
        });
        session.writeTerminalDone('message_complete', {
          requestId: resolvedRequestId,
          conversationId: ctx.conversation.id,
          message: savedAi,
          provider: 'wikimedia',
          model: 'commons-search',
          usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        });
        return;
      }

      if (imageIntent === 'generate_image') {
        session.writeEvent('activity', {
          stage: 'generating_image',
          detail: 'Generating image via centralized AI provider...',
        });
        const generated = await ImageGenerationService.generateImage({
          prompt: content.trim(),
          userId,
        });
        const captionText = generated.caption || `Generated image for: "${content.trim().slice(0, 120)}"`;
        const imageAttachment = [
          {
            id: `gen-img-${Date.now()}`,
            type: 'image',
            name: generated.filename,
            mimeType: generated.mimeType,
            size: 0,
            preview: generated.url,
            prompt: generated.prompt,
            provider: generated.provider,
            model: generated.model,
            isGeneratedImage: true,
          },
        ];
        session.writeEvent('token', { content: captionText });
        const savedAi = await ConversationService.saveAssistantMessage({
          conversationId: ctx.conversation.id,
          userId,
          content: captionText,
          mode: activeMode,
          provider: generated.provider,
          model: generated.model,
          attachments: imageAttachment,
        });
        session.writeTerminalDone('message_complete', {
          requestId: resolvedRequestId,
          conversationId: ctx.conversation.id,
          message: savedAi,
          provider: generated.provider,
          model: generated.model,
          usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        });
        return;
      }

      let generatedAttachments: unknown[] | undefined;
      if (imageIntent === 'image_and_code') {
        session.writeEvent('activity', {
          stage: 'generating_image',
          detail: 'Generating image and source code...',
        });
        const generated = await ImageGenerationService.generateImage({
          prompt: content.trim(),
          userId,
        });
        generatedAttachments = [
          {
            id: `gen-img-${Date.now()}`,
            type: 'image',
            name: generated.filename,
            mimeType: generated.mimeType,
            size: 0,
            preview: generated.url,
            prompt: generated.prompt,
            provider: generated.provider,
            model: generated.model,
            isGeneratedImage: true,
          },
        ];
      }

      const orchestration = AIOrchestratorService.analyzePrompt({
        prompt: content,
        mode: activeMode,
        requestedModel: model || ctx.conversation.model,
      });

      session.writeEvent('activity', {
        stage: 'orchestrating',
        detail: orchestration.stageLabel,
      });

      const [systemPromptBase, unifiedContext, routed] = await Promise.all([
        Promise.resolve(AIService.buildSystemInstructions(activeMode, content)),
        orchestration.needsRag
          ? HybridRagService.buildUnifiedContext({
              userId,
              conversationId: ctx.conversation.id,
              query: content,
            }).catch(() => '')
          : Promise.resolve(''),
        AIOrchestratorService.resolveDynamicRouting(
          orchestration,
          provider,
          model || ctx.conversation.model
        ),
      ]);
      const systemPrompt = `${systemPromptBase}${unifiedContext}`;
      const gatewayMessages: GatewayMessage[] = [
        { role: 'system', content: systemPrompt },
        ...ctx.priorHistory,
        { role: 'user', content: content.trim() },
      ];

      session.writeEvent('activity', {
        stage: 'generating',
        detail: `Streaming ${activeMode.toUpperCase()} response...`,
      });

      gen = AIGateway.stream({
        messages: gatewayMessages,
        model: routed.model || orchestration.recommendedModel || model || ctx.conversation.model,
        provider: routed.provider || provider,
        maxTokens: orchestration.maxTokens,
        temperature: orchestration.temperature,
        userId,
        conversationId: ctx.conversation.id,
        requestType: activeMode,
        feature: typeof feature === 'string' && feature.trim() ? feature.trim() : 'workspace_chat',
        requestId: resolvedRequestId,
        idleTimeoutMs: aiCfg.streamIdleTimeoutMs,
        overallTimeoutMs: aiCfg.streamOverallTimeoutMs,
        signal: session.signal,
      });

      while (true) {
        const step = await nextGeneratorStep(gen, session, aiCfg.streamIdleTimeoutMs + 5000);
        if (step.kind === 'aborted') {
          await gen.return?.(undefined as any).catch(() => {});
          if (session.isTimedOut()) {
            session.writeTerminalError({
              code: 'OVERALL_TIMEOUT',
              message: 'The AI response took too long to complete. Partial output was preserved — click Retry to try again.',
              retryable: true,
              partialOutput: fullText.length > 0,
            });
          } else {
            await persistUsageLog({
              requestId: resolvedRequestId,
              userId,
              provider: finalMeta.provider || provider || 'gemini',
              model: finalMeta.model || model || ctx.conversation.model || 'cancelled_stream',
              requestType: activeMode,
              feature: typeof feature === 'string' && feature.trim() ? feature.trim() : 'workspace_chat',
              latencyMs: 0,
              inputTokens: 0,
              outputTokens: 0,
              totalTokens: 0,
              usageEstimated: true,
              estimatedCost: 0,
              status: 'cancelled',
              errorCategory: 'client_aborted',
              errorMessage: 'Stream cancelled by client before completion',
            });
            session.end();
          }
          return;
        }
        if (step.kind === 'idle_timeout') {
          await gen.return?.(undefined as any).catch(() => {});
          session.writeTerminalError({
            code: 'IDLE_TIMEOUT',
            message: 'The AI response stalled while streaming. Partial output was preserved — click Retry to try again.',
            retryable: true,
            partialOutput: fullText.length > 0,
          });
          return;
        }
        const next = step.result;
        if (next.done) {
          if (next.value) {
            finalMeta = {
              provider: next.value.provider,
              model: next.value.model,
              inputTokens: next.value.inputTokens,
              outputTokens: next.value.outputTokens,
              totalTokens: next.value.totalTokens,
            };
          }
          break;
        }
        if (next.value) {
          fullText += next.value;
          session.writeEvent('token', { content: next.value });
          emitSharedConversationStream(ctx.conversation.id, {
            type: 'chunk',
            messageId: resolvedRequestId,
            chunk: next.value,
            mode: activeMode,
            model: finalMeta.model || model || ctx.conversation.model,
          });
        }
      }

      if (session.isDisconnected()) {
        session.end();
        return;
      }

      // Never save an empty or incomplete response as a completed assistant message
      if (!fullText.trim()) {
        session.writeTerminalError({
          code: 'EMPTY_RESPONSE',
          message: 'The AI provider returned an empty response. Please click Retry.',
          retryable: true,
          partialOutput: false,
        });
        return;
      }

      const savedAi = await ConversationService.saveAssistantMessage({
        conversationId: ctx.conversation.id,
        userId,
        content: fullText,
        mode: activeMode,
        provider: finalMeta.provider,
        model: finalMeta.model,
        ...(generatedAttachments ? { attachments: generatedAttachments } : {}),
      });

      void MemoryService.extractAndPersistFromTurn({
        userId,
        conversationId: ctx.conversation.id,
        userMessage: content,
      }).catch(() => {});

      emitSharedConversationStream(ctx.conversation.id, {
        type: 'done',
        messageId: resolvedRequestId,
        mode: activeMode,
        model: finalMeta.model,
      });

      session.writeTerminalDone('message_complete', {
        requestId: resolvedRequestId,
        conversationId: ctx.conversation.id,
        message: savedAi,
        provider: finalMeta.provider,
        model: finalMeta.model,
        usage: {
          inputTokens: finalMeta.inputTokens ?? 0,
          outputTokens: finalMeta.outputTokens ?? 0,
          totalTokens: finalMeta.totalTokens ?? 0,
        },
      });
    } catch (err: any) {
      if (gen) {
        await gen.return?.(undefined as any).catch(() => {});
      }
      if (session.isDisconnected()) {
        session.end();
        return;
      }
      const safeMsg = redactSecrets(err?.message || 'AI streaming failed.');
      const status = typeof err?.status === 'number' ? err.status : 500;
      const code =
        typeof err?.code === 'string' && err.code
          ? err.code
          : session.isTimedOut()
            ? 'OVERALL_TIMEOUT'
            : status === 429
              ? 'RATE_LIMITED'
              : status === 503
                ? 'AI_UNAVAILABLE'
                : 'STREAM_ERROR';
      session.writeTerminalError({
        code,
        message: safeMsg,
        retryable: err?.retryable ?? true,
        partialOutput: Boolean(err?.partialOutput || fullText.length > 0),
      });
    } finally {
      session.dispose();
    }
  }

  static async createShare(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const expiresInHours =
        typeof req.body?.expiresInHours === 'number' ? req.body.expiresInHours : undefined;
      const share = await ConversationService.createShareLink(userId, req.params.id, expiresInHours);
      res.status(201).json({ success: true, data: share });
    } catch (err: any) {
      res.status(err?.status || 500).json({
        success: false,
        error: { message: redactSecrets(err?.message || 'Failed to create share link') },
      });
    }
  }

  static async revokeShare(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const result = await ConversationService.revokeShareLink(userId, req.params.id);
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(err?.status || 500).json({
        success: false,
        error: { message: redactSecrets(err?.message || 'Failed to revoke share link') },
      });
    }
  }

  static async getShared(req: Request, res: Response) {
    try {
      const data = await ConversationService.getSharedConversation(req.params.token);
      res.json({ success: true, data });
    } catch (err: any) {
      res.status(err?.status || 500).json({
        success: false,
        error: { message: redactSecrets(err?.message || 'Shared conversation unavailable') },
      });
    }
  }

  static async submitFeedback(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const { id, messageId } = req.params;
      const raw = req.body?.feedback;
      if (raw !== 'like' && raw !== 'dislike' && raw !== null) {
        return res.status(400).json({
          success: false,
          error: { message: 'feedback must be "like", "dislike", or null' },
        });
      }
      const data = await ConversationService.submitMessageFeedback(userId, id, messageId, raw);

      const feedbackLabel =
        raw === 'like' ? 'Liked' : raw === 'dislike' ? 'Disliked' : 'Removed feedback on';
      emitRealtimeEvent({
        eventId: `chat_feedback_${messageId}_${Date.now()}`,
        type: 'chat_feedback',
        action: raw || 'removed',
        entityType: 'message',
        entityId: messageId,
        userId,
        title: `Chat Feedback: ${feedbackLabel}`,
        summary: `${req.user?.email || 'User'} ${feedbackLabel.toLowerCase()} an AI response (${data.feedbackContentType || 'general'})`,
        data: {
          conversationId: id,
          messageId,
          feedback: raw,
          feedbackContentType: data.feedbackContentType || null,
        },
      });

      return res.json({ success: true, data });
    } catch (err: any) {
      return res.status(err?.status || 500).json({
        success: false,
        error: { message: redactSecrets(err?.message || 'Failed to record feedback') },
      });
    }
  }
}
