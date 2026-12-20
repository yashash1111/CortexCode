import { Request, Response } from 'express';
import { ConversationService } from '../services/conversation.service';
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

function writeSseEvent(res: Response, event: string, data: unknown) {
  if (res.writableEnded) return;
  res.write(`event: ${event}\n`);
  res.write(`data: ${JSON.stringify(data)}\n\n`);
}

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
    const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    let clientDisconnected = false;
    let onDisconnectResolve: (() => void) | null = null;
    const disconnectPromise = new Promise<'disconnected'>((resolve) => {
      onDisconnectResolve = () => resolve('disconnected');
    });
    res.on('close', () => {
      if (!res.writableEnded) {
        clientDisconnected = true;
        onDisconnectResolve?.();
      }
    });

    try {
      const userId = req.user!.userId;
      const { id } = req.params;
      const { content, attachments, mode = 'chat', model, provider, feature, requestId: clientRequestId } = req.body;
      const resolvedRequestId =
        typeof clientRequestId === 'string' && clientRequestId.trim() ? clientRequestId.trim() : requestId;

      if (!content || typeof content !== 'string' || !content.trim()) {
        return res.status(400).json({ success: false, error: { message: 'Message content required' } });
      }

      const activeMode = normalizeChatMode(mode);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();

      writeSseEvent(res, 'activity', { stage: 'saving', detail: 'Saving message & loading context...' });

      const ctx = await ConversationService.saveUserMessageAndLoadContext({
        userId,
        convId: id,
        content,
        mode: activeMode,
        attachments,
      });

      writeSseEvent(res, 'message_start', {
        requestId,
        conversationId: ctx.conversation.id,
        userMessageId: ctx.userMessage.id,
        mode: activeMode,
        title: ctx.conversation.title,
      });

      if (clientDisconnected) {
        res.end();
        return;
      }

      const imageIntent = classifyImageIntent(content);

      if (imageIntent === 'image_search') {
        writeSseEvent(res, 'activity', { stage: 'image_search', detail: 'Searching image sources...' });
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
        writeSseEvent(res, 'token', { content: summaryText });
        const savedAi = await ConversationService.saveAssistantMessage({
          conversationId: ctx.conversation.id,
          userId,
          content: summaryText,
          mode: activeMode,
          provider: 'wikimedia',
          model: 'commons-search',
          attachments: attachmentsPayload,
        });
        writeSseEvent(res, 'message_complete', {
          requestId,
          conversationId: ctx.conversation.id,
          message: savedAi,
          provider: 'wikimedia',
          model: 'commons-search',
          usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        });
        res.end();
        return;
      }

      if (imageIntent === 'generate_image') {
        writeSseEvent(res, 'activity', {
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
        writeSseEvent(res, 'token', { content: captionText });
        const savedAi = await ConversationService.saveAssistantMessage({
          conversationId: ctx.conversation.id,
          userId,
          content: captionText,
          mode: activeMode,
          provider: generated.provider,
          model: generated.model,
          attachments: imageAttachment,
        });
        writeSseEvent(res, 'message_complete', {
          requestId,
          conversationId: ctx.conversation.id,
          message: savedAi,
          provider: generated.provider,
          model: generated.model,
          usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        });
        res.end();
        return;
      }

      let generatedAttachments: unknown[] | undefined;
      if (imageIntent === 'image_and_code') {
        writeSseEvent(res, 'activity', {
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

      writeSseEvent(res, 'activity', {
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

      let fullText = '';
      let finalMeta: {
        provider?: string;
        model?: string;
        inputTokens?: number;
        outputTokens?: number;
        totalTokens?: number;
      } = {};

      const gen = AIGateway.stream({
        messages: gatewayMessages,
        model: routed.model || orchestration.recommendedModel || model || ctx.conversation.model,
        provider: routed.provider || provider,
        maxTokens: orchestration.maxTokens,
        temperature: orchestration.temperature,
        userId,
        requestType: activeMode,
        feature: typeof feature === 'string' && feature.trim() ? feature.trim() : 'workspace_chat',
        requestId: resolvedRequestId,
      });

      while (true) {
        if (clientDisconnected) {
          await gen.return?.(undefined as any);
          break;
        }
        const raced = await Promise.race([
          gen.next().then((r) => ({ kind: 'next' as const, r })),
          disconnectPromise.then(() => ({ kind: 'disconnected' as const })),
        ]);
        if (raced.kind === 'disconnected') {
          void gen.return?.(undefined as any);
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
          break;
        }
        const next = raced.r;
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
          writeSseEvent(res, 'token', { content: next.value });
          emitSharedConversationStream(ctx.conversation.id, {
            type: 'chunk',
            messageId: resolvedRequestId,
            chunk: next.value,
            mode: activeMode,
            model: finalMeta.model || model || ctx.conversation.model,
          });
        }
      }

      if (clientDisconnected) {
        // Save partial output if any was streamed before abort
        if (fullText.trim()) {
          await ConversationService.saveAssistantMessage({
            conversationId: ctx.conversation.id,
            content: fullText,
            mode: activeMode,
            provider: finalMeta.provider,
            model: finalMeta.model,
          }).catch(() => {});
        }
        if (!res.writableEnded) res.end();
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

      writeSseEvent(res, 'message_complete', {
        requestId,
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
      res.end();
    } catch (err: any) {
      const safeMsg = redactSecrets(err?.message || 'AI streaming failed.');
      const status = typeof err?.status === 'number' ? err.status : 500;
      if (!res.headersSent) {
        res.status(status).json({ success: false, error: { message: safeMsg } });
      } else {
        writeSseEvent(res, 'error', {
          requestId,
          code: status === 429 ? 'RATE_LIMITED' : status === 503 ? 'AI_UNAVAILABLE' : 'STREAM_ERROR',
          message: safeMsg,
        });
        if (!res.writableEnded) res.end();
      }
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
