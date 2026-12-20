import { CentralAIProviderName } from '../aiConfig';
import { redactSecrets } from '../secretRedactor';

export interface AdapterMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AdapterCallParams {
  apiKey: string;
  accountId?: string;
  model: string;
  messages: AdapterMessage[];
  temperature: number;
  maxTokens: number;
  responseFormat: 'text' | 'json';
  timeoutMs: number;
  /** Per-chunk idle timeout for streaming reads (resets on every received chunk). */
  idleTimeoutMs?: number;
  /** Overall hard deadline for the entire streaming generation. */
  overallTimeoutMs?: number;
  /** External abort signal (e.g. client disconnect / Stop Generation / controller deadline). */
  signal?: AbortSignal;
}

export interface AdapterCallResult {
  content: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  usageEstimated: boolean;
}

export type NormalizedErrorKind =
  | 'rate_limit'
  | 'auth_error'
  | 'upstream_error'
  | 'timeout'
  | 'network'
  | 'bad_request'
  | 'cancelled'
  | 'unknown';

export type TimeoutPhase = 'connect' | 'idle' | 'overall';

export class ProviderNormalizedError extends Error {
  provider: CentralAIProviderName;
  kind: NormalizedErrorKind;
  statusCode?: number;
  retryableSameProvider: boolean;
  fallbackAllowed: boolean;
  timeoutPhase?: TimeoutPhase;
  partialOutput?: boolean;

  constructor(params: {
    provider: CentralAIProviderName;
    kind: NormalizedErrorKind;
    message: string;
    statusCode?: number;
    retryableSameProvider: boolean;
    fallbackAllowed: boolean;
    timeoutPhase?: TimeoutPhase;
    partialOutput?: boolean;
  }) {
    super(redactSecrets(params.message));
    this.name = 'ProviderNormalizedError';
    this.provider = params.provider;
    this.kind = params.kind;
    this.statusCode = params.statusCode;
    this.retryableSameProvider = params.retryableSameProvider;
    this.fallbackAllowed = params.fallbackAllowed;
    this.timeoutPhase = params.timeoutPhase;
    this.partialOutput = params.partialOutput;
  }
}

export function approxTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function classifyProviderError(provider: CentralAIProviderName, err: unknown): ProviderNormalizedError {
  if (err instanceof ProviderNormalizedError) return err;

  const axiosErr = err as {
    code?: string;
    message?: string;
    response?: { status?: number; data?: { error?: { message?: string }; message?: string } };
  };
  const status = axiosErr?.response?.status;
  const rawMsg =
    axiosErr?.response?.data?.error?.message ||
    axiosErr?.response?.data?.message ||
    axiosErr?.message ||
    'Provider request failed';
  const safeMsg = redactSecrets(rawMsg);

  if (status === 400 || status === 422) {
    return new ProviderNormalizedError({
      provider,
      kind: 'bad_request',
      statusCode: status,
      message: safeMsg,
      retryableSameProvider: false,
      fallbackAllowed: false,
    });
  }

  if (status === 401 || status === 403) {
    return new ProviderNormalizedError({
      provider,
      kind: 'auth_error',
      statusCode: status,
      message: safeMsg,
      retryableSameProvider: false,
      fallbackAllowed: true,
    });
  }

  if (status === 429) {
    return new ProviderNormalizedError({
      provider,
      kind: 'rate_limit',
      statusCode: status,
      message: safeMsg,
      retryableSameProvider: false,
      fallbackAllowed: true,
    });
  }

  const lowerMsg = safeMsg.toLowerCase();
  if (
    (status && [500, 502, 503, 504].includes(status)) ||
    lowerMsg.includes('high demand') ||
    lowerMsg.includes('overloaded') ||
    lowerMsg.includes('temporarily unavailable')
  ) {
    return new ProviderNormalizedError({
      provider,
      kind: 'upstream_error',
      statusCode: status || 503,
      message: safeMsg,
      retryableSameProvider: true,
      fallbackAllowed: true,
    });
  }

  const code = (axiosErr?.code || '').toUpperCase();
  const errName = (err as { name?: string })?.name || '';

  if (code === 'STREAM_ABORTED' || errName === 'AbortError' || lowerMsg.includes('aborted by client') || lowerMsg.includes('user aborted')) {
    if (code === 'STREAM_IDLE_TIMEOUT' || lowerMsg.includes('idle timeout')) {
      return new ProviderNormalizedError({
        provider,
        kind: 'timeout',
        statusCode: 504,
        message: safeMsg,
        retryableSameProvider: true,
        fallbackAllowed: true,
        timeoutPhase: 'idle',
      });
    }
    if (code === 'STREAM_OVERALL_TIMEOUT' || lowerMsg.includes('overall') || lowerMsg.includes('deadline')) {
      return new ProviderNormalizedError({
        provider,
        kind: 'timeout',
        statusCode: 504,
        message: safeMsg,
        retryableSameProvider: false,
        fallbackAllowed: true,
        timeoutPhase: 'overall',
      });
    }
    if (lowerMsg.includes('this operation was aborted') || lowerMsg.includes('signal is aborted')) {
      return new ProviderNormalizedError({
        provider,
        kind: 'cancelled',
        statusCode: 499,
        message: 'Generation cancelled.',
        retryableSameProvider: false,
        fallbackAllowed: false,
      });
    }
    return new ProviderNormalizedError({
      provider,
      kind: 'cancelled',
      statusCode: 499,
      message: safeMsg || 'Generation cancelled.',
      retryableSameProvider: false,
      fallbackAllowed: false,
    });
  }

  if (
    code === 'ECONNABORTED' ||
    code === 'ETIMEDOUT' ||
    code === 'STREAM_IDLE_TIMEOUT' ||
    code === 'STREAM_OVERALL_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT' ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    errName === 'TimeoutError' ||
    lowerMsg.includes('timeout') ||
    lowerMsg.includes('timed out')
  ) {
    const timeoutPhase: TimeoutPhase =
      code === 'STREAM_IDLE_TIMEOUT' || lowerMsg.includes('idle')
        ? 'idle'
        : code === 'STREAM_OVERALL_TIMEOUT' || lowerMsg.includes('overall') || lowerMsg.includes('deadline')
          ? 'overall'
          : 'connect';
    return new ProviderNormalizedError({
      provider,
      kind: 'timeout',
      statusCode: status || 504,
      message: safeMsg,
      retryableSameProvider: timeoutPhase !== 'overall',
      fallbackAllowed: true,
      timeoutPhase,
    });
  }

  if (['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(code)) {
    return new ProviderNormalizedError({
      provider,
      kind: 'network',
      statusCode: status,
      message: safeMsg,
      retryableSameProvider: true,
      fallbackAllowed: true,
    });
  }

  return new ProviderNormalizedError({
    provider,
    kind: 'unknown',
    statusCode: status,
    message: safeMsg,
    retryableSameProvider: false,
    fallbackAllowed: true,
  });
}

export interface ProviderAdapter {
  readonly id: CentralAIProviderName;
  generate(params: AdapterCallParams): Promise<AdapterCallResult>;
  stream?(params: AdapterCallParams): AsyncGenerator<string, AdapterCallResult, unknown>;
  validateConnection(apiKey: string, model: string, timeoutMs: number, accountId?: string): Promise<{ ok: boolean; latencyMs: number; error?: string }>;
}

/**
 * Links an internal AbortController to an optional parent AbortSignal and timeout.
 * Guarantees cleanup of both the timeout and event listener.
 */
export function createLinkedAbortController(parentSignal?: AbortSignal, timeoutMs?: number) {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(parentSignal?.reason ?? new Error('Stream aborted by client'));
    }
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const timer =
    timeoutMs && timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          if (!controller.signal.aborted) {
            const err = new Error(`Upstream request timed out after ${timeoutMs}ms`) as Error & { code?: string };
            err.code = 'ETIMEDOUT';
            controller.abort(err);
          }
        }, timeoutMs)
      : null;

  const cleanup = () => {
    if (timer) clearTimeout(timer);
    if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
  };

  return {
    controller,
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup,
  };
}

/**
 * Reads a single chunk from a ReadableStreamDefaultReader with per-chunk idle timeout,
 * overall generation deadline, and external AbortSignal propagation.
 */
export async function readChunkWithTimeouts(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  opts: {
    provider: CentralAIProviderName;
    idleTimeoutMs: number;
    deadlineAtMs: number;
    signal?: AbortSignal;
    onAbort?: () => void;
  }
): Promise<ReadableStreamReadResult<Uint8Array>> {
  if (opts.signal?.aborted) {
    opts.onAbort?.();
    throw new ProviderNormalizedError({
      provider: opts.provider,
      kind: 'cancelled',
      statusCode: 499,
      message: 'Generation cancelled by client.',
      retryableSameProvider: false,
      fallbackAllowed: false,
    });
  }

  const remainingOverallMs = opts.deadlineAtMs - Date.now();
  if (remainingOverallMs <= 0) {
    opts.onAbort?.();
    throw new ProviderNormalizedError({
      provider: opts.provider,
      kind: 'timeout',
      statusCode: 504,
      message: `${opts.provider} stream exceeded overall generation deadline`,
      retryableSameProvider: false,
      fallbackAllowed: true,
      timeoutPhase: 'overall',
    });
  }

  const effectiveWaitMs = Math.min(opts.idleTimeoutMs, remainingOverallMs);
  const isOverallBound = remainingOverallMs <= opts.idleTimeoutMs;

  let timer: NodeJS.Timeout | null = null;
  let onAbortHandler: (() => void) | null = null;

  try {
    return await new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        fn();
      };

      onAbortHandler = () => {
        finish(() => {
          opts.onAbort?.();
          reject(
            new ProviderNormalizedError({
              provider: opts.provider,
              kind: 'cancelled',
              statusCode: 499,
              message: 'Generation cancelled by client.',
              retryableSameProvider: false,
              fallbackAllowed: false,
            })
          );
        });
      };

      if (opts.signal) {
        opts.signal.addEventListener('abort', onAbortHandler, { once: true });
      }

      timer = setTimeout(() => {
        finish(() => {
          opts.onAbort?.();
          reject(
            new ProviderNormalizedError({
              provider: opts.provider,
              kind: 'timeout',
              statusCode: 504,
              message: isOverallBound
                ? `${opts.provider} stream exceeded overall generation deadline`
                : `${opts.provider} stream stalled (idle timeout after ${opts.idleTimeoutMs}ms)`,
              retryableSameProvider: !isOverallBound,
              fallbackAllowed: true,
              timeoutPhase: isOverallBound ? 'overall' : 'idle',
            })
          );
        });
      }, effectiveWaitMs);

      reader.read().then(
        (res) => finish(() => resolve(res)),
        (err) => finish(() => reject(err))
      );
    });
  } finally {
    if (timer) clearTimeout(timer);
    if (opts.signal && onAbortHandler) {
      opts.signal.removeEventListener('abort', onAbortHandler);
    }
  }
}
