import { Request, Response } from 'express';
import { getAIConfig } from '../../ai/services/aiConfig';
import { AIGateway, GatewayMessage } from '../../ai/services/aiGateway';
import { AIService } from '../../ai/services/aiService';
import { redactSecrets } from '../../ai/services/secretRedactor';
import { initSseStreamSession, nextGeneratorStep } from '../services/sseStream';

const DEMO_MAX_TURNS = 15;

export class DemoChatController {
  static async chat(req: Request, res: Response) {
    try {
      const { message, history = [], mode = 'chat', model, requestId: clientRequestId } = req.body;

      if (!message || typeof message !== 'string' || message.trim() === '') {
        return res.status(400).json({
          success: false,
          error: { message: 'Message is required.' },
        });
      }

      if (Array.isArray(history) && history.length > DEMO_MAX_TURNS * 2) {
        return res.status(400).json({
          success: false,
          error: { message: 'Demo conversation limit reached. Sign up for unlimited conversations.' },
        });
      }

      const windowedHistory: GatewayMessage[] = Array.isArray(history)
        ? history
            .filter((m: any) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
            .slice(-12)
            .map((m: any) => ({ role: m.role, content: m.content }))
        : [];

      const systemPrompt = AIService.buildSystemInstructions(mode, message.trim());
      const result = await AIGateway.generate({
        messages: [
          { role: 'system', content: systemPrompt },
          ...windowedHistory,
          { role: 'user', content: message.trim() },
        ],
        model,
        requestType: `demo_${mode}`,
        requestId: typeof clientRequestId === 'string' && clientRequestId.trim() ? clientRequestId.trim() : undefined,
      });

      return res.json({
        success: true,
        data: {
          content: result.content,
          provider: result.provider,
          model: result.model,
          latencyMs: result.latencyMs,
        },
      });
    } catch (err: any) {
      const safeMsg = redactSecrets(err?.message || 'Unknown error');
      console.error('[DemoChatController] Error:', safeMsg);
      const status = typeof err?.status === 'number' ? err.status : 500;
      return res.status(status).json({
        success: false,
        error: {
          message:
            status === 429 || status === 503
              ? safeMsg
              : 'AI service is temporarily unavailable. Please try again shortly.',
        },
      });
    }
  }

  static async stream(req: Request, res: Response) {
    const { message, history = [], mode = 'chat', model, requestId: clientRequestId } = req.body || {};

    if (!message || typeof message !== 'string' || message.trim() === '') {
      return res.status(400).json({ success: false, error: { message: 'Message is required.' } });
    }

    if (Array.isArray(history) && history.length > DEMO_MAX_TURNS * 2) {
      return res.status(400).json({
        success: false,
        error: { message: 'Demo conversation limit reached. Sign up for unlimited conversations.' },
      });
    }

    const requestId =
      typeof clientRequestId === 'string' && clientRequestId.trim()
        ? clientRequestId.trim()
        : `demo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const aiCfg = getAIConfig();
    const session = initSseStreamSession(req, res, {
      requestId,
      overallTimeoutMs: aiCfg.streamOverallTimeoutMs,
      heartbeatIntervalMs: 15_000,
    });

    let fullText = '';
    let gen: ReturnType<typeof AIGateway.stream> | null = null;

    try {
      const windowedHistory: GatewayMessage[] = Array.isArray(history)
        ? history
            .filter((m: any) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
            .slice(-12)
            .map((m: any) => ({ role: m.role, content: m.content }))
        : [];

      session.writeEvent('activity', {
        requestId,
        stage: 'generating',
        detail: 'Generating response...',
      });

      const systemPrompt = AIService.buildSystemInstructions(mode, message.trim());
      gen = AIGateway.stream({
        messages: [
          { role: 'system', content: systemPrompt },
          ...windowedHistory,
          { role: 'user', content: message.trim() },
        ],
        model,
        requestType: `demo_stream_${mode}`,
        feature: 'demo_chat',
        requestId,
        idleTimeoutMs: aiCfg.streamIdleTimeoutMs,
        overallTimeoutMs: aiCfg.streamOverallTimeoutMs,
        signal: session.signal,
      });

      let finalMeta: { provider?: string; model?: string; totalTokens?: number } = {};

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
            session.end();
          }
          return;
        }
        if (step.kind === 'idle_timeout') {
          await gen.return?.(undefined as any).catch(() => {});
          session.writeTerminalError({
            code: 'IDLE_TIMEOUT',
            message: 'The AI response stalled while streaming. Please retry.',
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
              totalTokens: next.value.totalTokens,
            };
          }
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

      session.writeTerminalDone('message_complete', {
        requestId,
        provider: finalMeta.provider,
        model: finalMeta.model,
        usage: { totalTokens: finalMeta.totalTokens ?? 0 },
      });
    } catch (err: any) {
      if (gen) {
        await gen.return?.(undefined as any).catch(() => {});
      }
      if (session.isDisconnected()) {
        session.end();
        return;
      }
      const safeMsg = redactSecrets(err?.message || 'AI streaming failed. Please try again.');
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
      console.error('[DemoChatController.stream] Error:', safeMsg);
      session.writeTerminalError({
        code,
        message: status === 429 || status === 503 || err?.partialOutput ? safeMsg : 'AI streaming was interrupted. Please try again.',
        retryable: err?.retryable ?? true,
        partialOutput: Boolean(err?.partialOutput || fullText.length > 0),
      });
    } finally {
      session.dispose();
    }
  }
}
