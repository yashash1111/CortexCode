import prisma from '../../../config/prisma';
import { estimateModelCost } from '../../../config/modelPricing';
import { detectPromptInjection, sanitizeUserPrompt } from '../../../shared/utils/promptGuard';
import {
  ALL_CENTRAL_PROVIDER_IDS,
  CENTRAL_PROVIDERS,
  CentralAIProviderName,
  getAIConfig,
  getProviderCredentials,
} from './aiConfig';
import { AIQuotaService } from './aiQuotaService';
import { ProviderHealthManager } from './providerHealth';
import { redactSecrets } from './secretRedactor';
import {
  logStreamEvent,
  recordFallbackAttemptMetric,
  recordProviderFailureMetric,
  recordStreamFailure,
  recordStreamSuccess,
} from './streamMetrics';
import { emitRealtimeEvent } from '../../realtime/socket.service';
import { cloudflareAdapter } from './providers/cloudflareAdapter';
import { geminiAdapter } from './providers/geminiAdapter';
import { groqAdapter } from './providers/groqAdapter';
import { openrouterAdapter } from './providers/openrouterAdapter';
import {
  AdapterCallParams,
  AdapterCallResult,
  ProviderAdapter,
  ProviderNormalizedError,
  approxTokens,
  classifyProviderError,
} from './providers/types';

export type AIProviderName = CentralAIProviderName;

export interface GatewayMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AIGatewayRequest {
  messages: GatewayMessage[];
  provider?: AIProviderName | 'auto';
  model?: string;
  temperature?: number;
  maxTokens?: number;
  responseFormat?: 'text' | 'json';
  timeoutMs?: number;
  idleTimeoutMs?: number;
  overallTimeoutMs?: number;
  signal?: AbortSignal;
  conversationId?: string;
  userId?: string;
  workspaceId?: string;
  requestType?: string;
  feature?: string;
  requestId?: string;
  /** @deprecated Ignored in centralized mode; backend credentials are always used. */
  userKeys?: Record<string, string | undefined>;
}

export interface AIGatewayResponse {
  content: string;
  json?: any;
  provider: string;
  model: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  usageEstimated: boolean;
  estimatedCost: number;
}

export class TemporaryAIUnavailableError extends Error {
  status = 503;
  constructor(message = 'AI service is temporarily unavailable. Please try again in a few moments.') {
    super(message);
    this.name = 'TemporaryAIUnavailableError';
  }
}

const DEFAULT_ADAPTERS: Record<CentralAIProviderName, ProviderAdapter> = {
  gemini: geminiAdapter,
  groq: groqAdapter,
  openrouter: openrouterAdapter,
  cloudflare: cloudflareAdapter,
};

let adapterOverrides: Partial<Record<CentralAIProviderName, ProviderAdapter>> = {};

function getAdapter(provider: CentralAIProviderName): ProviderAdapter {
  return adapterOverrides[provider] || DEFAULT_ADAPTERS[provider];
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const loggedRequestIds = new Set<string>();
const MAX_LOGGED_REQUEST_IDS = 10_000;

function markRequestLogged(requestId?: string): boolean {
  if (!requestId) return true;
  if (loggedRequestIds.has(requestId)) return false;
  loggedRequestIds.add(requestId);
  if (loggedRequestIds.size > MAX_LOGGED_REQUEST_IDS) {
    const first = loggedRequestIds.values().next().value;
    if (first) loggedRequestIds.delete(first);
  }
  return true;
}

export type UsageLogStatus = 'success' | 'error' | 'cancelled' | 'rate_limited';

export async function persistUsageLog(params: {
  requestId?: string;
  userId?: string;
  workspaceId?: string;
  provider: string;
  model: string;
  requestType: string;
  feature?: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  usageEstimated?: boolean;
  estimatedCost: number;
  status: UsageLogStatus;
  errorCategory?: string;
  errorMessage?: string;
}) {
  if (!markRequestLogged(params.requestId)) {
    return;
  }
  try {
    const created = await prisma.usageLog.create({
      data: {
        userId: params.userId || null,
        workspaceId: params.workspaceId || null,
        provider: params.provider,
        model: params.model,
        requestType: params.requestType,
        latencyMs: Math.max(0, Math.round(params.latencyMs)),
        inputTokens: Math.max(0, Math.round(params.inputTokens)),
        outputTokens: Math.max(0, Math.round(params.outputTokens)),
        totalTokens: Math.max(0, Math.round(params.totalTokens)),
        estimatedCost: Number.isFinite(params.estimatedCost) ? params.estimatedCost : 0,
        status: params.status,
        errorMessage: params.errorMessage ? redactSecrets(params.errorMessage).slice(0, 500) : null,
        metadata: {
          usageEstimated: Boolean(params.usageEstimated),
          feature: params.feature || params.requestType,
          ...(params.errorCategory ? { errorCategory: params.errorCategory } : {}),
          ...(params.requestId ? { requestId: params.requestId } : {}),
        },
      },
    });

    emitRealtimeEvent({
      eventId: `ai_usage_${created.id}`,
      type: 'ai_usage',
      userId: params.userId || undefined,
      title:
        params.status === 'success'
          ? 'AI Request Completed'
          : params.status === 'cancelled'
            ? 'AI Request Cancelled'
            : params.status === 'rate_limited'
              ? 'AI Request Rate-Limited'
              : 'AI Request Failed',
      summary: `${params.provider}/${params.model} (${params.feature || params.requestType}) • ${params.totalTokens} tokens • ${Math.round(params.latencyMs)}ms`,
      data: {
        usageLogId: created.id,
        provider: params.provider,
        model: params.model,
        requestType: params.requestType,
        feature: params.feature || params.requestType,
        status: params.status,
        totalTokens: params.totalTokens,
        latencyMs: Math.round(params.latencyMs),
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    console.warn('[AIGateway] Failed to persist UsageLog:', redactSecrets(msg));
  }
}

export class AIGateway {
  static setAdapterOverridesForTests(overrides: Partial<Record<CentralAIProviderName, ProviderAdapter>>) {
    adapterOverrides = overrides;
  }

  static clearAdapterOverridesForTests() {
    adapterOverrides = {};
  }

  static getConfiguredProviders(): Record<CentralAIProviderName, boolean> {
    return {
      gemini: getProviderCredentials('gemini').configured,
      groq: getProviderCredentials('groq').configured,
      openrouter: getProviderCredentials('openrouter').configured,
      cloudflare: getProviderCredentials('cloudflare').configured,
    };
  }

  private static sanitizeMessages(messages: GatewayMessage[], maxInputChars: number): GatewayMessage[] {
    const cleanedMessages = messages.map((m) => {
      const cleaned = sanitizeUserPrompt(m.content || '');
      if (m.role === 'user' && detectPromptInjection(cleaned)) {
        console.warn('[AIGateway] Potential prompt-injection pattern detected in user input');
      }
      return { role: m.role, content: cleaned };
    });

    // Preserve the latest message first so history never truncates the user's current prompt to ""
    const total = cleanedMessages.reduce((acc, m) => acc + m.content.length, 0);
    if (total <= maxInputChars) return cleanedMessages;

    const lastIdx = cleanedMessages.length - 1;
    const lastMsg = cleanedMessages[lastIdx];
    const lastBudget = Math.min(lastMsg.content.length, Math.max(Math.floor(maxInputChars * 0.4), 2000), maxInputChars);
    let remaining = Math.max(0, maxInputChars - lastBudget);

    return cleanedMessages.map((m, i) => {
      if (i === lastIdx) {
        return { role: m.role, content: m.content.slice(0, lastBudget) };
      }
      const sliced = m.content.slice(0, remaining);
      remaining = Math.max(0, remaining - sliced.length);
      return { role: m.role, content: sliced };
    });
  }

  private static async resolveOrderedProviders(preferred?: AIProviderName | 'auto') {
    const cfg = getAIConfig();
    const effective = await ProviderHealthManager.getEffectiveConfigs();
    const enabledAndConfigured = effective.filter((c) => c.enabled && c.configured && ProviderHealthManager.isAvailable(c.provider));

    const preferredId =
      preferred && preferred !== 'auto' && ALL_CENTRAL_PROVIDER_IDS.includes(preferred)
        ? preferred
        : cfg.defaultProvider;

    const preferredEntry = enabledAndConfigured.find((c) => c.provider === preferredId);
    const ordered = preferredEntry
      ? [preferredEntry, ...enabledAndConfigured.filter((c) => c.provider !== preferredId)]
      : enabledAndConfigured;

    if (!cfg.fallbackEnabled && ordered.length > 1) {
      return [ordered[0]];
    }
    return ordered;
  }

  private static selectModelForProvider(
    provider: CentralAIProviderName,
    configuredModel: string,
    requestedModel?: string
  ): string {
    const def = CENTRAL_PROVIDERS[provider];
    if (requestedModel && def.supportedModels.includes(requestedModel)) {
      return requestedModel;
    }
    return configuredModel || def.defaultModel;
  }

  static async generate(req: AIGatewayRequest): Promise<AIGatewayResponse> {
    const cfg = getAIConfig();
    const requestId = req.requestId || `gen_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const responseFormat = req.responseFormat ?? 'text';
    const requestType = req.requestType || (responseFormat === 'json' ? 'json' : 'chat');
    const feature = req.feature || requestType;

    try {
      await AIQuotaService.enforceUserFairUse(req.userId);
    } catch (quotaErr: any) {
      await persistUsageLog({
        requestId,
        userId: req.userId,
        workspaceId: req.workspaceId,
        provider: req.provider && req.provider !== 'auto' ? req.provider : cfg.defaultProvider,
        model: req.model || 'quota_enforced',
        requestType,
        feature,
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        usageEstimated: true,
        estimatedCost: 0,
        status: 'rate_limited',
        errorCategory: 'rate_limit',
        errorMessage: quotaErr?.message || 'Fair-use rate limit exceeded',
      });
      throw quotaErr;
    }

    const sanitizedMessages = this.sanitizeMessages(req.messages, cfg.maxInputChars);
    const temperature = req.temperature ?? 0.7;
    const maxTokens = Math.min(cfg.maxOutputTokens, req.maxTokens ?? 2048);
    const timeoutMs = req.timeoutMs ?? cfg.timeoutMs;

    if (process.env.AI_MOCK_MODE === 'true') {
      const start = Date.now();
      const lastUser = [...sanitizedMessages].reverse().find((m) => m.role === 'user')?.content || '';
      let parsedJson: unknown;
      let content: string;

      if (requestType === 'eval_judge') {
        parsedJson = {
          contextRelevance: 0.92,
          answerFaithfulness: 0.95,
          citationPrecision: 0.9,
          reasoning: 'Deterministic mock evaluation: answer is grounded in retrieved sources.',
        };
        content = JSON.stringify(parsedJson);
      } else if (requestType === 'eval_dataset_gen') {
        parsedJson = {
          items: [
            {
              question: 'What is described in the indexed document?',
              expectedSource: 'document',
              groundTruth: 'Grounded summary from indexed workspace chunk.',
            },
          ],
        };
        content = JSON.stringify(parsedJson);
      } else if (responseFormat === 'json') {
        parsedJson = { status: 'ok', ok: true, summary: 'Deterministic mock JSON response' };
        content = JSON.stringify(parsedJson);
      } else {
        content = `Deterministic grounded response for "${lastUser.slice(0, 120)}" [1].`;
      }

      const inputTokens = approxTokens(sanitizedMessages.map((x) => x.content).join(' '));
      const outputTokens = approxTokens(content);
      const totalTokens = inputTokens + outputTokens;
      const latencyMs = Date.now() - start;

      await persistUsageLog({
        requestId,
        userId: req.userId,
        workspaceId: req.workspaceId,
        provider: 'mock',
        model: 'mock-deterministic-v1',
        requestType,
        feature,
        latencyMs,
        inputTokens,
        outputTokens,
        totalTokens,
        usageEstimated: true,
        estimatedCost: 0,
        status: 'success',
      });

      return {
        content,
        ...(parsedJson !== undefined ? { json: parsedJson } : {}),
        provider: 'mock',
        model: 'mock-deterministic-v1',
        latencyMs,
        inputTokens,
        outputTokens,
        totalTokens,
        usageEstimated: true,
        estimatedCost: 0,
      };
    }

    const candidates = await this.resolveOrderedProviders(req.provider);
    if (candidates.length === 0) {
      throw new TemporaryAIUnavailableError(
        'AI service is temporarily unavailable because no healthy central providers are currently available.'
      );
    }

    const overallStart = Date.now();
    const errors: string[] = [];
    let lastErrorKind = 'provider_error';
    let rateLimitedCount = 0;
    let failedProviderCount = 0;

    for (let idx = 0; idx < candidates.length; idx++) {
      const candidate = candidates[idx];
      const creds = getProviderCredentials(candidate.provider);
      if (!creds.configured || !creds.apiKey) continue;

      const adapter = getAdapter(candidate.provider);
      const model = this.selectModelForProvider(candidate.provider, candidate.selectedModel, req.model);
      const effectiveResponseFormat =
        responseFormat === 'json' && !CENTRAL_PROVIDERS[candidate.provider].supportsJsonMode ? 'text' : responseFormat;

      const maxAttempts = 1 + cfg.maxRetries;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const attemptStart = Date.now();
        try {
          const callParams: AdapterCallParams = {
            apiKey: creds.apiKey,
            accountId: creds.accountId,
            model,
            messages: sanitizedMessages,
            temperature,
            maxTokens,
            responseFormat: effectiveResponseFormat,
            timeoutMs,
          };

          const result: AdapterCallResult = await adapter.generate(callParams);

          let parsedJson: unknown;
          if (responseFormat === 'json') {
            const cleanedJson = result.content.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
            try {
              parsedJson = JSON.parse(cleanedJson);
            } catch {
              throw new ProviderNormalizedError({
                provider: candidate.provider,
                kind: 'upstream_error',
                message: `Provider ${candidate.provider} returned invalid JSON`,
                retryableSameProvider: false,
                fallbackAllowed: true,
              });
            }
          }

          const latencyMs = Date.now() - attemptStart;
          const estimatedCost = estimateModelCost(result.model, result.inputTokens, result.outputTokens);

          await ProviderHealthManager.recordSuccess(candidate.provider, result.model, latencyMs);
          await persistUsageLog({
            requestId,
            userId: req.userId,
            workspaceId: req.workspaceId,
            provider: candidate.provider,
            model: result.model,
            requestType,
            feature,
            latencyMs,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            totalTokens: result.totalTokens,
            usageEstimated: result.usageEstimated,
            estimatedCost,
            status: 'success',
          });

          return {
            content: result.content,
            ...(parsedJson !== undefined ? { json: parsedJson } : {}),
            provider: candidate.provider,
            model: result.model,
            latencyMs,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            totalTokens: result.totalTokens,
            usageEstimated: result.usageEstimated,
            estimatedCost,
          };
        } catch (rawErr) {
          const norm = classifyProviderError(candidate.provider, rawErr);
          const attemptLatency = Date.now() - attemptStart;

          if (!norm.fallbackAllowed) {
            await persistUsageLog({
              requestId,
              userId: req.userId,
              workspaceId: req.workspaceId,
              provider: candidate.provider,
              model,
              requestType,
              feature,
              latencyMs: attemptLatency,
              inputTokens: 0,
              outputTokens: 0,
              totalTokens: 0,
              usageEstimated: true,
              estimatedCost: 0,
              status: norm.kind === 'rate_limit' ? 'rate_limited' : 'error',
              errorCategory: norm.kind,
              errorMessage: norm.message,
            });
            const badReqErr = new Error(norm.message) as Error & { status?: number };
            badReqErr.status = norm.statusCode || 400;
            throw badReqErr;
          }

          const hasMoreAttempts = norm.retryableSameProvider && attempt + 1 < maxAttempts;
          if (hasMoreAttempts) {
            const backoffMs = Math.min(1500, 150 * Math.pow(2, attempt));
            await sleep(backoffMs);
            continue;
          }

          const healthStatus =
            norm.kind === 'rate_limit'
              ? 'rate_limited'
              : norm.kind === 'auth_error'
              ? 'auth_error'
              : 'degraded';

          await ProviderHealthManager.recordFailure({
            provider: candidate.provider,
            model,
            status: healthStatus,
            statusCode: norm.statusCode,
            latencyMs: attemptLatency,
            errorMessage: norm.message,
            cooldownMs: norm.kind === 'rate_limit' ? 30_000 : undefined,
            isFallbackTrigger: idx + 1 < candidates.length,
          });

          lastErrorKind = norm.kind;
          failedProviderCount += 1;
          if (norm.kind === 'rate_limit') rateLimitedCount += 1;
          errors.push(`${candidate.provider}: ${norm.message}`);
          console.warn(`[AIGateway] Provider ${candidate.provider} failed (${norm.kind}): ${norm.message}`);
          break;
        }
      }
    }

    const totalLatencyMs = Date.now() - overallStart;
    const finalFailureStatus: UsageLogStatus =
      failedProviderCount > 0 && rateLimitedCount === failedProviderCount ? 'rate_limited' : 'error';
    await persistUsageLog({
      requestId,
      userId: req.userId,
      workspaceId: req.workspaceId,
      provider: candidates[0]?.provider || 'none',
      model: req.model || 'unknown',
      requestType,
      feature,
      latencyMs: totalLatencyMs,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      usageEstimated: true,
      estimatedCost: 0,
      status: finalFailureStatus,
      errorCategory: lastErrorKind,
      errorMessage: errors.join(' | '),
    });

    throw new TemporaryAIUnavailableError(
      'AI service is temporarily unavailable across configured providers. Please try again shortly.'
    );
  }

  static async *stream(req: AIGatewayRequest): AsyncGenerator<string, AIGatewayResponse, unknown> {
    const cfg = getAIConfig();
    const requestId = req.requestId || `str_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const requestType = req.requestType || 'stream';
    const feature = req.feature || requestType;

    try {
      await AIQuotaService.enforceUserFairUse(req.userId);
    } catch (quotaErr: any) {
      await persistUsageLog({
        requestId,
        userId: req.userId,
        workspaceId: req.workspaceId,
        provider: req.provider && req.provider !== 'auto' ? req.provider : cfg.defaultProvider,
        model: req.model || 'quota_enforced',
        requestType,
        feature,
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        usageEstimated: true,
        estimatedCost: 0,
        status: 'rate_limited',
        errorCategory: 'rate_limit',
        errorMessage: quotaErr?.message || 'Fair-use rate limit exceeded',
      });
      throw quotaErr;
    }

    const sanitizedMessages = this.sanitizeMessages(req.messages, cfg.maxInputChars);
    const temperature = req.temperature ?? 0.7;
    const maxTokens = Math.min(cfg.maxOutputTokens, req.maxTokens ?? 2048);
    const timeoutMs = req.timeoutMs ?? cfg.timeoutMs;
    const idleTimeoutMs = req.idleTimeoutMs ?? cfg.streamIdleTimeoutMs;
    const overallTimeoutMs = req.overallTimeoutMs ?? cfg.streamOverallTimeoutMs;
    const overallDeadlineMs = Date.now() + overallTimeoutMs;

    if (req.signal?.aborted) {
      recordStreamFailure('client_aborted');
      const abortErr = new Error('Stream cancelled by client before start.') as Error & { status?: number; code?: string };
      abortErr.status = 499;
      abortErr.code = 'CLIENT_ABORTED';
      throw abortErr;
    }

    if (process.env.AI_MOCK_MODE === 'true') {
      const lastUser = sanitizedMessages.filter((m) => m.role === 'user').pop()?.content || '';
      const content = `Deterministic grounded stream response for "${lastUser.slice(0, 120)}" [1].`;
      yield content;
      const inputTokens = approxTokens(sanitizedMessages.map((x) => x.content).join(' '));
      const outputTokens = approxTokens(content);
      const totalTokens = inputTokens + outputTokens;
      recordStreamSuccess({ firstTokenLatencyMs: 5, totalDurationMs: 5 });
      await persistUsageLog({
        requestId,
        userId: req.userId,
        workspaceId: req.workspaceId,
        provider: 'mock',
        model: 'mock-deterministic-v1',
        requestType,
        feature,
        latencyMs: 5,
        inputTokens,
        outputTokens,
        totalTokens,
        usageEstimated: true,
        estimatedCost: 0,
        status: 'success',
      });
      return {
        content,
        provider: 'mock',
        model: 'mock-deterministic-v1',
        latencyMs: 5,
        inputTokens,
        outputTokens,
        totalTokens,
        usageEstimated: true,
        estimatedCost: 0,
      };
    }

    const candidates = await this.resolveOrderedProviders(req.provider);
    if (candidates.length === 0) {
      recordStreamFailure('provider_error');
      await persistUsageLog({
        requestId,
        userId: req.userId,
        workspaceId: req.workspaceId,
        provider: 'none',
        model: req.model || 'unknown',
        requestType,
        feature,
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        usageEstimated: true,
        estimatedCost: 0,
        status: 'error',
        errorCategory: 'provider_unavailable',
        errorMessage: 'No healthy central AI providers available',
      });
      throw new TemporaryAIUnavailableError();
    }

    const start = Date.now();
    const errors: string[] = [];
    let streamSettled = false;
    let activeProvider: string = candidates[0]?.provider || 'unknown';
    let activeModel: string = req.model || 'unknown';
    let yieldedText = '';
    let lastErrorKind = 'provider_error';
    let lastTimeoutPhase: string | undefined;
    let rateLimitedCount = 0;
    let failedProviderCount = 0;
    let fallbackCount = 0;
    let firstTokenAtMs: number | null = null;
    let lastActivityAtMs = start;
    let maxInterTokenMs = 0;

    logStreamEvent({
      event: 'stream_start',
      requestId,
      conversationId: req.conversationId,
      provider: activeProvider,
      model: activeModel,
      status: 'started',
    });

    try {
      for (let idx = 0; idx < candidates.length; idx++) {
        if (req.signal?.aborted) {
          break;
        }
        const remainingOverallMs = overallDeadlineMs - Date.now();
        if (remainingOverallMs <= 0) {
          lastErrorKind = 'timeout';
          lastTimeoutPhase = 'overall';
          errors.push('Overall stream deadline exceeded before next provider attempt');
          break;
        }

        const candidate = candidates[idx];
        const creds = getProviderCredentials(candidate.provider);
        if (!creds.configured || !creds.apiKey) continue;

        if (idx > 0) {
          fallbackCount += 1;
          recordFallbackAttemptMetric();
          logStreamEvent({
            event: 'provider_fallback',
            requestId,
            conversationId: req.conversationId,
            provider: candidate.provider,
            model: candidate.selectedModel,
            fallbackCount,
            reason: lastErrorKind,
          });
        }

        const adapter = getAdapter(candidate.provider);
        const model = this.selectModelForProvider(candidate.provider, candidate.selectedModel, req.model);
        activeProvider = candidate.provider;
        activeModel = model;
        const attemptStart = Date.now();
        let gen: AsyncGenerator<string, AdapterCallResult, unknown> | null = null;

        try {
          let finalResult: AdapterCallResult;

          if (adapter.stream) {
            gen = adapter.stream({
              apiKey: creds.apiKey,
              accountId: creds.accountId,
              model,
              messages: sanitizedMessages,
              temperature,
              maxTokens,
              responseFormat: 'text',
              timeoutMs: Math.min(timeoutMs, remainingOverallMs),
              idleTimeoutMs: Math.min(idleTimeoutMs, remainingOverallMs),
              overallTimeoutMs: remainingOverallMs,
              signal: req.signal,
            });

            let yieldedAny = false;
            while (true) {
              if (req.signal?.aborted) {
                break;
              }
              const next = await gen.next();
              if (next.done) {
                finalResult = next.value;
                break;
              }
              if (next.value) {
                const now = Date.now();
                if (firstTokenAtMs === null) {
                  firstTokenAtMs = now;
                } else {
                  const gap = now - lastActivityAtMs;
                  if (gap > maxInterTokenMs) maxInterTokenMs = gap;
                }
                lastActivityAtMs = now;
                yieldedAny = true;
                yieldedText += next.value;
                yield next.value;
              }
            }
            if (req.signal?.aborted) {
              break;
            }
            if (!yieldedAny && !finalResult!.content) {
              throw new Error(`Empty stream from ${candidate.provider}`);
            }
          } else {
            // Non-streaming fallback adapter (e.g., Cloudflare Workers AI)
            finalResult = await adapter.generate({
              apiKey: creds.apiKey,
              accountId: creds.accountId,
              model,
              messages: sanitizedMessages,
              temperature,
              maxTokens,
              responseFormat: 'text',
              timeoutMs: Math.min(timeoutMs, remainingOverallMs),
              signal: req.signal,
            });
            const now = Date.now();
            if (firstTokenAtMs === null) firstTokenAtMs = now;
            lastActivityAtMs = now;
            yieldedText += finalResult.content;
            yield finalResult.content;
          }

          const latencyMs = Date.now() - attemptStart;
          const totalDurationMs = Date.now() - start;
          const ttftMs = firstTokenAtMs !== null ? firstTokenAtMs - start : null;
          const estimatedCost = estimateModelCost(finalResult!.model, finalResult!.inputTokens, finalResult!.outputTokens);
          streamSettled = true;
          recordStreamSuccess({ firstTokenLatencyMs: ttftMs, totalDurationMs });
          logStreamEvent({
            event: 'stream_complete',
            requestId,
            conversationId: req.conversationId,
            provider: candidate.provider,
            model: finalResult!.model,
            ttftMs,
            maxInterTokenMs,
            totalDurationMs,
            lastActivityAgoMs: Date.now() - lastActivityAtMs,
            outputTokens: finalResult!.outputTokens,
            fallbackCount,
            status: 'success',
          });
          await ProviderHealthManager.recordSuccess(candidate.provider, finalResult!.model, latencyMs);
          await persistUsageLog({
            requestId,
            userId: req.userId,
            workspaceId: req.workspaceId,
            provider: candidate.provider,
            model: finalResult!.model,
            requestType,
            feature,
            latencyMs,
            inputTokens: finalResult!.inputTokens,
            outputTokens: finalResult!.outputTokens,
            totalTokens: finalResult!.totalTokens,
            usageEstimated: finalResult!.usageEstimated,
            estimatedCost,
            status: 'success',
          });

          return {
            content: finalResult!.content,
            provider: candidate.provider,
            model: finalResult!.model,
            latencyMs,
            inputTokens: finalResult!.inputTokens,
            outputTokens: finalResult!.outputTokens,
            totalTokens: finalResult!.totalTokens,
            usageEstimated: finalResult!.usageEstimated,
            estimatedCost,
          };
        } catch (rawErr) {
          const norm = classifyProviderError(candidate.provider, rawErr);
          if (req.signal?.aborted || norm.kind === 'cancelled') {
            break;
          }
          if (!norm.fallbackAllowed) {
            streamSettled = true;
            recordStreamFailure('provider_error');
            logStreamEvent({
              event: 'stream_error',
              requestId,
              conversationId: req.conversationId,
              provider: candidate.provider,
              model,
              ttftMs: firstTokenAtMs !== null ? firstTokenAtMs - start : null,
              maxInterTokenMs,
              totalDurationMs: Date.now() - start,
              lastActivityAgoMs: Date.now() - lastActivityAtMs,
              fallbackCount,
              status: 'error',
              reason: norm.kind,
              partialOutput: yieldedText.length > 0,
            });
            await persistUsageLog({
              requestId,
              userId: req.userId,
              workspaceId: req.workspaceId,
              provider: candidate.provider,
              model,
              requestType,
              feature,
              latencyMs: Date.now() - attemptStart,
              inputTokens: 0,
              outputTokens: approxTokens(yieldedText),
              totalTokens: approxTokens(yieldedText),
              usageEstimated: true,
              estimatedCost: 0,
              status: norm.kind === 'rate_limit' ? 'rate_limited' : 'error',
              errorCategory: norm.kind,
              errorMessage: norm.message,
            });
            const badReqErr = new Error(norm.message) as Error & { status?: number; code?: string; partialOutput?: boolean };
            badReqErr.status = norm.statusCode || 400;
            badReqErr.code = norm.kind;
            badReqErr.partialOutput = yieldedText.length > 0;
            throw badReqErr;
          }
          recordProviderFailureMetric();
          await ProviderHealthManager.recordFailure({
            provider: candidate.provider,
            model,
            status: norm.kind === 'rate_limit' ? 'rate_limited' : norm.kind === 'auth_error' ? 'auth_error' : 'degraded',
            statusCode: norm.statusCode,
            latencyMs: Date.now() - attemptStart,
            errorMessage: norm.message,
            cooldownMs: norm.kind === 'rate_limit' ? 30_000 : norm.timeoutPhase === 'idle' ? 30_000 : undefined,
            isFallbackTrigger: idx + 1 < candidates.length && yieldedText.length === 0,
          });
          lastErrorKind = norm.kind;
          lastTimeoutPhase = norm.timeoutPhase;
          failedProviderCount += 1;
          if (norm.kind === 'rate_limit') rateLimitedCount += 1;
          errors.push(`${candidate.provider}: ${norm.message}`);

          // IMPORTANT: Never switch providers after partial output has already been delivered to the user.
          if (yieldedText.length > 0) {
            streamSettled = true;
            const reason =
              norm.timeoutPhase === 'idle'
                ? 'idle_timeout'
                : norm.timeoutPhase === 'overall'
                  ? 'overall_timeout'
                  : 'provider_error';
            recordStreamFailure(reason);
            logStreamEvent({
              event: norm.kind === 'timeout' ? 'stream_timeout' : 'stream_error',
              requestId,
              conversationId: req.conversationId,
              provider: candidate.provider,
              model,
              ttftMs: firstTokenAtMs !== null ? firstTokenAtMs - start : null,
              maxInterTokenMs,
              totalDurationMs: Date.now() - start,
              lastActivityAgoMs: Date.now() - lastActivityAtMs,
              outputTokens: approxTokens(yieldedText),
              fallbackCount,
              status: 'error',
              reason,
              partialOutput: true,
            });
            await persistUsageLog({
              requestId,
              userId: req.userId,
              workspaceId: req.workspaceId,
              provider: candidate.provider,
              model,
              requestType,
              feature,
              latencyMs: Date.now() - attemptStart,
              inputTokens: approxTokens(sanitizedMessages.map((x) => x.content).join(' ')),
              outputTokens: approxTokens(yieldedText),
              totalTokens: approxTokens(sanitizedMessages.map((x) => x.content).join(' ')) + approxTokens(yieldedText),
              usageEstimated: true,
              estimatedCost: 0,
              status: 'error',
              errorCategory: reason,
              errorMessage: norm.message,
            });
            const partialErr = new Error(
              norm.kind === 'timeout'
                ? 'The AI response stalled partway through. Partial output was preserved — click Retry to continue.'
                : 'The AI connection was interrupted partway through. Partial output was preserved — click Retry.'
            ) as Error & { status?: number; code?: string; partialOutput?: boolean; retryable?: boolean };
            partialErr.status = norm.statusCode || 504;
            partialErr.code = reason.toUpperCase();
            partialErr.partialOutput = true;
            partialErr.retryable = true;
            throw partialErr;
          }
        } finally {
          if (gen && gen.return) {
            await gen.return(undefined as any).catch(() => {});
          }
        }
      }

      if (req.signal?.aborted) {
        // Handled cleanly in finally as client_aborted
        throw Object.assign(new Error('Generation cancelled by client.'), {
          status: 499,
          code: 'CLIENT_ABORTED',
          partialOutput: yieldedText.length > 0,
        });
      }

      streamSettled = true;
      const failureReason =
        lastTimeoutPhase === 'idle'
          ? 'idle_timeout'
          : lastTimeoutPhase === 'overall'
            ? 'overall_timeout'
            : 'provider_error';
      recordStreamFailure(failureReason);
      const finalFailureStatus: UsageLogStatus =
        failedProviderCount > 0 && rateLimitedCount === failedProviderCount ? 'rate_limited' : 'error';
      logStreamEvent({
        event: lastErrorKind === 'timeout' ? 'stream_timeout' : 'stream_error',
        requestId,
        conversationId: req.conversationId,
        provider: candidates[0]?.provider || 'none',
        model: req.model || 'unknown',
        ttftMs: firstTokenAtMs !== null ? firstTokenAtMs - start : null,
        maxInterTokenMs,
        totalDurationMs: Date.now() - start,
        lastActivityAgoMs: Date.now() - lastActivityAtMs,
        fallbackCount,
        status: finalFailureStatus,
        reason: failureReason,
        partialOutput: false,
      });
      await persistUsageLog({
        requestId,
        userId: req.userId,
        workspaceId: req.workspaceId,
        provider: candidates[0]?.provider || 'none',
        model: req.model || 'unknown',
        requestType,
        feature,
        latencyMs: Date.now() - start,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        usageEstimated: true,
        estimatedCost: 0,
        status: finalFailureStatus,
        errorCategory: failureReason,
        errorMessage: errors.join(' | '),
      });

      const unavailErr = new TemporaryAIUnavailableError(
        lastErrorKind === 'timeout'
          ? 'The AI provider took too long to respond. Please try again.'
          : 'AI streaming service is temporarily unavailable across configured providers. Please try again shortly.'
      ) as TemporaryAIUnavailableError & { code?: string; retryable?: boolean };
      unavailErr.code = failureReason.toUpperCase();
      unavailErr.retryable = true;
      throw unavailErr;
    } finally {
      // If the caller terminated the generator early (e.g., client disconnected / Stop button), record cancelled usage.
      if (!streamSettled) {
        recordStreamFailure('client_aborted');
        logStreamEvent({
          event: 'stream_cancelled',
          requestId,
          conversationId: req.conversationId,
          provider: activeProvider,
          model: activeModel,
          ttftMs: firstTokenAtMs !== null ? firstTokenAtMs - start : null,
          maxInterTokenMs,
          totalDurationMs: Date.now() - start,
          lastActivityAgoMs: Date.now() - lastActivityAtMs,
          outputTokens: yieldedText ? approxTokens(yieldedText) : 0,
          fallbackCount,
          status: 'cancelled',
          reason: 'client_aborted',
          partialOutput: yieldedText.length > 0,
        });
        const inputTokens = approxTokens(sanitizedMessages.map((x) => x.content).join(' '));
        const outputTokens = yieldedText ? approxTokens(yieldedText) : 0;
        const totalTokens = inputTokens + outputTokens;
        await persistUsageLog({
          requestId,
          userId: req.userId,
          workspaceId: req.workspaceId,
          provider: activeProvider,
          model: activeModel,
          requestType,
          feature,
          latencyMs: Date.now() - start,
          inputTokens,
          outputTokens,
          totalTokens,
          usageEstimated: true,
          estimatedCost: estimateModelCost(activeModel, inputTokens, outputTokens),
          status: 'cancelled',
          errorCategory: 'client_aborted',
          errorMessage: 'Stream cancelled by client before completion',
        });
      }
    }
  }
}
