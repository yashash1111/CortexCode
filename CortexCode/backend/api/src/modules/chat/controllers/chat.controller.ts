import { Request, Response } from 'express';
import { getAIConfig } from '../../ai/services/aiConfig';
import { AIGateway, GatewayMessage, persistUsageLog } from '../../ai/services/aiGateway';
import { AIService } from '../../ai/services/aiService';
import { normalizeChatMode } from '../../ai/services/modePrompts';
import { redactSecrets } from '../../ai/services/secretRedactor';
import { ConversationService } from '../services/conversation.service';
import { initSseStreamSession, nextGeneratorStep } from '../services/sseStream';
import { ActivityService, mapChatModeToActivityAction } from '../../profile/services/activity.service';

export class ChatController {
  static async handleChat(req: Request, res: Response) {
    try {
      const {
        message,
        messages = [],
        conversationId,
        history = [],
        mode = 'chat',
        model,
        provider,
        workspaceId,
        feature,
        requestId,
      } = req.body;

      const promptText = message || (messages.length > 0 ? messages[messages.length - 1]?.content : '');

      if (!promptText || typeof promptText !== 'string' || promptText.trim() === '') {
        return res.status(400).json({
          success: false,
          error: { code: 'INVALID_REQUEST', message: 'Message content is required.' },
        });
      }

      const formattedHistory: GatewayMessage[] = (history.length > 0 ? history : messages.slice(0, -1))
        .slice(-12)
        .map((m: any) => ({
          role: m.role === 'assistant' || m.role === 'model' ? 'assistant' : 'user',
          content: String(m.content || m.text || ''),
        }));

      const systemPrompt = AIService.buildSystemInstructions(mode, promptText.trim());
      const gatewayMessages: GatewayMessage[] = [
        { role: 'system', content: systemPrompt },
        ...formattedHistory,
        { role: 'user', content: promptText.trim() },
      ];

      const result = await AIGateway.generate({
        messages: gatewayMessages,
        model,
        provider,
        userId: req.user?.userId,
        workspaceId,
        requestType: normalizeChatMode(mode),
        feature: typeof feature === 'string' && feature.trim() ? feature.trim() : 'chat',
        requestId: typeof requestId === 'string' && requestId.trim() ? requestId.trim() : undefined,
      });

      if (req.user?.userId) {
        ActivityService.recordUserActivity(
          req.user.userId,
          mapChatModeToActivityAction(mode),
          { mode, conversationId: conversationId || null, source: 'chat_sync' }
        ).catch(() => {});
      }

      return res.status(200).json({
        success: true,
        data: {
          content: result.content,
          conversationId: conversationId || `conv-${Date.now()}`,
          model: result.model,
          provider: result.provider,
          latencyMs: result.latencyMs,
          usage: {
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            totalTokens: result.totalTokens,
            estimatedCost: result.estimatedCost,
          },
          timestamp: new Date().toISOString(),
        },
      });
    } catch (err: any) {
      const safeMsg = redactSecrets(err?.message || 'Unknown AI error');
      console.error('[Chat] Controller error:', safeMsg);
      const status = typeof err?.status === 'number' ? err.status : undefined;
      const isRateLimit = status === 429 || safeMsg.includes('429') || safeMsg.toLowerCase().includes('quota');
      const isUnavailable = status === 503 || safeMsg.includes('temporarily unavailable') || safeMsg.includes('not configured') || safeMsg.includes('No AI provider');
      const httpStatus = status || (isRateLimit ? 429 : isUnavailable ? 503 : 500);

      return res.status(httpStatus).json({
        success: false,
        error: {
          code: isRateLimit ? 'RATE_LIMITED' : isUnavailable ? 'AI_UNAVAILABLE' : 'AI_SERVICE_ERROR',
          message: isRateLimit
            ? (err?.message && status === 429 ? safeMsg : 'Too many requests. Please try again shortly.')
            : isUnavailable
            ? 'AI service is temporarily unavailable. Please try again shortly.'
            : 'Cortex AI could not generate a response. Please try again.',
        },
      });
    }
  }

  static async streamChat(req: Request, res: Response) {
    const fallbackRequestId = `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const userId = req.user?.userId;
    const { message, messages = [], conversationId, history = [], mode = 'chat', model, provider, workspaceId, feature, requestId: clientRequestId } = req.body || {};
    const resolvedRequestId = typeof clientRequestId === 'string' && clientRequestId.trim() ? clientRequestId.trim() : fallbackRequestId;
    const promptText = message || (messages.length > 0 ? messages[messages.length - 1]?.content : '');

    if (!promptText || typeof promptText !== 'string' || !promptText.trim()) {
      return res.status(400).json({
        success: false,
        error: { code: 'INVALID_REQUEST', message: 'Message content is required.' },
      });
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
    let finalMeta: { provider?: string; model?: string; totalTokens?: number; inputTokens?: number; outputTokens?: number } = {};

    try {
      let resolvedConvId = conversationId || `conv-${Date.now()}`;
      let userMessageId: string | undefined;
      let priorHistory: GatewayMessage[] = (history.length > 0 ? history : messages.slice(0, -1))
        .slice(-12)
        .map((m: any) => ({
          role: m.role === 'assistant' || m.role === 'model' ? 'assistant' : 'user',
          content: String(m.content || m.text || ''),
        }));

      if (userId && conversationId) {
        session.writeEvent('activity', { stage: 'saving', detail: 'Saving message & loading context...' });
        const ctx = await ConversationService.saveUserMessageAndLoadContext({
          userId,
          convId: conversationId,
          content: promptText,
          mode: activeMode,
        });
        resolvedConvId = ctx.conversation.id;
        userMessageId = ctx.userMessage.id;
        priorHistory = ctx.priorHistory;
      }

      if (session.isDisconnected()) {
        session.end();
        return;
      }

      session.writeEvent('message_start', {
        requestId: resolvedRequestId,
        conversationId: resolvedConvId,
        userMessageId,
        mode: activeMode,
      });

      session.writeEvent('activity', {
        stage: 'generating',
        detail: `Streaming ${activeMode.toUpperCase()} response...`,
      });

      const systemPrompt = AIService.buildSystemInstructions(activeMode, promptText.trim());
      const gatewayMessages: GatewayMessage[] = [
        { role: 'system', content: systemPrompt },
        ...priorHistory,
        { role: 'user', content: promptText.trim() },
      ];

      gen = AIGateway.stream({
        messages: gatewayMessages,
        model,
        provider,
        userId,
        workspaceId,
        conversationId: resolvedConvId,
        requestType: activeMode,
        feature: typeof feature === 'string' && feature.trim() ? feature.trim() : 'chat_stream',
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
              message: 'The response took too long to complete. Partial output was preserved — please retry.',
              retryable: true,
              partialOutput: fullText.length > 0,
            });
          } else {
            await persistUsageLog({
              requestId: resolvedRequestId,
              userId,
              workspaceId,
              provider: finalMeta.provider || provider || 'gemini',
              model: finalMeta.model || model || 'cancelled_stream',
              requestType: activeMode,
              feature: typeof feature === 'string' && feature.trim() ? feature.trim() : 'chat_stream',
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
            message: 'The AI response stalled while streaming. Partial output was preserved — please retry.',
            retryable: true,
            partialOutput: fullText.length > 0,
          });
          return;
        }
        const next = step.result;
        if (next.done) {
          if (next.value) finalMeta = next.value;
          break;
        }
        if (next.value) {
          fullText += next.value;
          session.writeEvent('token', { content: next.value });
        }
      }

      if (session.isDisconnected()) {
        session.end();
        return;
      }

      if (!fullText.trim()) {
        session.writeTerminalError({
          code: 'EMPTY_RESPONSE',
          message: 'The AI provider returned an empty response. Please try again.',
          retryable: true,
          partialOutput: false,
        });
        return;
      }

      let savedMessage: unknown = { role: 'assistant', content: fullText, mode: activeMode };
      if (userId && conversationId) {
        savedMessage = await ConversationService.saveAssistantMessage({
          conversationId: resolvedConvId,
          userId,
          content: fullText,
          mode: activeMode,
          provider: finalMeta.provider,
          model: finalMeta.model,
        });
      }

      if (userId) {
        ActivityService.recordUserActivity(
          userId,
          mapChatModeToActivityAction(activeMode),
          { mode: activeMode, conversationId: resolvedConvId, source: 'chat_stream' }
        ).catch(() => {});
      }

      session.writeTerminalDone('message_complete', {
        requestId: resolvedRequestId,
        conversationId: resolvedConvId,
        message: savedMessage,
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
      const safeMsg = redactSecrets(err?.message || 'AI streaming failed');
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
}
