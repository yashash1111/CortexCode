export type StreamErrorCode =
  | 'CONNECT_TIMEOUT'
  | 'IDLE_TIMEOUT'
  | 'OVERALL_TIMEOUT'
  | 'UNEXPECTED_EOF'
  | 'PROVIDER_ERROR'
  | 'EMPTY_RESPONSE'
  | 'ABORTED'
  | 'NETWORK_ERROR';

export class StreamLifecycleError extends Error {
  code: StreamErrorCode;
  retryable: boolean;
  partialContent: string;

  constructor(params: {
    code: StreamErrorCode;
    message: string;
    retryable?: boolean;
    partialContent?: string;
  }) {
    super(params.message);
    this.name = 'StreamLifecycleError';
    this.code = params.code;
    this.retryable = params.retryable ?? params.code !== 'ABORTED';
    this.partialContent = params.partialContent ?? '';
  }
}

export interface StreamConsumptionResult {
  content: string;
  completed: boolean;
  sawTerminal: boolean;
  completePayload?: Record<string, unknown>;
  lastActivityAt: number;
}

export interface ConsumeSseOptions {
  response: Response;
  signal: AbortSignal;
  /** Idle timeout waiting for the next valid SSE frame or heartbeat (resets on every chunk/activity). */
  idleTimeoutMs?: number;
  /** Hard upper bound on total generation time. */
  overallTimeoutMs?: number;
  /** Require explicit terminal signal (`message_complete` or `[DONE]`) to consider stream complete. */
  requireTerminalEvent?: boolean;
  onToken?: (token: string, accumulated: string) => void;
  onActivity?: (detail: string, payload: Record<string, unknown>) => void;
  onMessageStart?: (payload: Record<string, unknown>) => void;
  onComplete?: (payload: Record<string, unknown>) => void;
}

export const DEFAULT_STREAM_CONNECT_TIMEOUT_MS = 18_000;
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 28_000;
export const DEFAULT_STREAM_OVERALL_TIMEOUT_MS = 95_000;

export function createStreamRequestId(prefix = 'chat'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Fetches an SSE endpoint with a dedicated connect timeout linked to the caller's AbortController.
 */
export async function fetchWithConnectTimeout(
  url: string,
  init: RequestInit,
  parentSignal: AbortSignal,
  connectTimeoutMs = DEFAULT_STREAM_CONNECT_TIMEOUT_MS
): Promise<Response> {
  if (parentSignal.aborted) {
    throw new StreamLifecycleError({
      code: 'ABORTED',
      message: 'Generation stopped.',
      retryable: false,
    });
  }

  const connectController = new AbortController();
  let timedOut = false;

  const onParentAbort = () => connectController.abort(parentSignal.reason);
  parentSignal.addEventListener('abort', onParentAbort, { once: true });

  const timer = setTimeout(() => {
    timedOut = true;
    connectController.abort();
  }, connectTimeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: connectController.signal,
    });
  } catch (err) {
    if (parentSignal.aborted) {
      throw new StreamLifecycleError({
        code: 'ABORTED',
        message: 'Generation stopped.',
        retryable: false,
      });
    }
    if (timedOut) {
      throw new StreamLifecycleError({
        code: 'CONNECT_TIMEOUT',
        message: 'The AI server took too long to respond. Please retry.',
        retryable: true,
      });
    }
    const msg = err instanceof Error ? err.message : 'Network error connecting to AI server.';
    throw new StreamLifecycleError({
      code: 'NETWORK_ERROR',
      message: msg,
      retryable: true,
    });
  } finally {
    clearTimeout(timer);
    parentSignal.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Consumes a Server-Sent Events stream with:
 * - Idle timeout reset on valid SSE activity (tokens, activity, message_start, or heartbeat comments)
 * - Overall hard generation deadline
 * - Explicit event-type parsing (`token`, `activity`, `message_start`, `message_complete`, `error`, raw `data:`)
 * - Terminal event verification (`[DONE]` or `message_complete`)
 * - Proper TextDecoder flushing at EOF
 * - Guaranteed reader.cancel() and reader.releaseLock() cleanup
 */
export async function consumeSseStream(opts: ConsumeSseOptions): Promise<StreamConsumptionResult> {
  const {
    response,
    signal,
    idleTimeoutMs = DEFAULT_STREAM_IDLE_TIMEOUT_MS,
    overallTimeoutMs = DEFAULT_STREAM_OVERALL_TIMEOUT_MS,
    requireTerminalEvent = true,
    onToken,
    onActivity,
    onMessageStart,
    onComplete,
  } = opts;

  if (!response.body) {
    throw new StreamLifecycleError({
      code: 'EMPTY_RESPONSE',
      message: 'Streaming response body was empty. Please retry.',
      retryable: true,
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const deadlineAt = Date.now() + overallTimeoutMs;

  let buffer = '';
  let accumulated = '';
  let sawTerminal = false;
  let completePayload: Record<string, unknown> | undefined;
  let lastActivityAt = Date.now();
  let currentEventName = 'message';
  let currentDataLines: string[] = [];

  const readNextChunk = async (): Promise<ReadableStreamReadResult<Uint8Array>> => {
    if (signal.aborted) {
      throw new StreamLifecycleError({
        code: 'ABORTED',
        message: 'Generation stopped.',
        retryable: false,
        partialContent: accumulated,
      });
    }

    const remainingOverallMs = deadlineAt - Date.now();
    if (remainingOverallMs <= 0) {
      throw new StreamLifecycleError({
        code: 'OVERALL_TIMEOUT',
        message: accumulated
          ? 'Response exceeded maximum time limit. Partial output was preserved — click Retry.'
          : 'The AI took too long to respond. Please click Retry.',
        retryable: true,
        partialContent: accumulated,
      });
    }

    const effectiveTimeoutMs = Math.min(idleTimeoutMs, remainingOverallMs);
    const isOverallBound = remainingOverallMs <= idleTimeoutMs;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let onAbort: (() => void) | null = null;

    try {
      return await new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
        let settled = false;
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          fn();
        };

        onAbort = () => {
          finish(() =>
            reject(
              new StreamLifecycleError({
                code: 'ABORTED',
                message: 'Generation stopped.',
                retryable: false,
                partialContent: accumulated,
              })
            )
          );
        };
        signal.addEventListener('abort', onAbort, { once: true });

        timer = setTimeout(() => {
          finish(() =>
            reject(
              new StreamLifecycleError({
                code: isOverallBound ? 'OVERALL_TIMEOUT' : 'IDLE_TIMEOUT',
                message: isOverallBound
                  ? accumulated
                    ? 'Response exceeded maximum time limit. Partial output was preserved — click Retry.'
                    : 'The AI took too long to respond. Please click Retry.'
                  : accumulated
                    ? 'The AI stopped responding mid-answer. Partial output was preserved — click Retry.'
                    : 'The AI is taking too long to start responding. Please click Retry.',
                retryable: true,
                partialContent: accumulated,
              })
            )
          );
        }, effectiveTimeoutMs);

        reader.read().then(
          (res) => finish(() => resolve(res)),
          (err) => finish(() => reject(err))
        );
      });
    } finally {
      if (timer) clearTimeout(timer);
      if (onAbort) signal.removeEventListener('abort', onAbort);
    }
  };

  const dispatchFrame = (eventName: string, dataLines: string[]) => {
    if (dataLines.length === 0) return;
    const dataStr = dataLines.join('\n').trim();
    if (!dataStr) return;

    lastActivityAt = Date.now();

    if (dataStr === '[DONE]') {
      sawTerminal = true;
      return;
    }

    let parsed: Record<string, unknown>;
    try {
      const candidate = JSON.parse(dataStr);
      if (!candidate || typeof candidate !== 'object') return;
      parsed = candidate as Record<string, unknown>;
    } catch {
      // Ignore malformed / fragmented non-JSON chunk gracefully
      return;
    }

    if (eventName === 'error' || (eventName === 'message' && parsed.error)) {
      const errMsg =
        typeof parsed.message === 'string' && parsed.message
          ? parsed.message
          : typeof parsed.error === 'string' && parsed.error
            ? parsed.error
            : 'The AI encountered an error while responding. Please retry.';
      const rawCode = typeof parsed.code === 'string' ? parsed.code.toUpperCase() : '';
      const mappedCode: StreamErrorCode =
        rawCode === 'IDLE_TIMEOUT'
          ? 'IDLE_TIMEOUT'
          : rawCode === 'OVERALL_TIMEOUT'
            ? 'OVERALL_TIMEOUT'
            : rawCode === 'EMPTY_RESPONSE'
              ? 'EMPTY_RESPONSE'
              : 'PROVIDER_ERROR';
      throw new StreamLifecycleError({
        code: mappedCode,
        message: errMsg,
        retryable: typeof parsed.retryable === 'boolean' ? parsed.retryable : true,
        partialContent: accumulated,
      });
    }

    if (eventName === 'activity') {
      const detail = typeof parsed.detail === 'string' ? parsed.detail : '';
      onActivity?.(detail, parsed);
      return;
    }

    if (eventName === 'message_start') {
      onMessageStart?.(parsed);
      return;
    }

    if (eventName === 'message_complete') {
      sawTerminal = true;
      completePayload = parsed;
      onComplete?.(parsed);
      return;
    }

    // Handle `event: token` and raw unnamed `data:` frames (OpenAI/Gemini/Express compatibility)
    const token =
      extractTokenText(parsed);
    if (token) {
      accumulated += token;
      onToken?.(token, accumulated);
    }
  };

  const processLines = (lines: string[]) => {
    for (const rawLine of lines) {
      const line = rawLine.replace(/\r$/, '');
      if (line === '') {
        dispatchFrame(currentEventName, currentDataLines);
        currentEventName = 'message';
        currentDataLines = [];
        continue;
      }
      if (line.startsWith(':')) {
        // SSE heartbeat / comment counts as valid liveness activity
        lastActivityAt = Date.now();
        continue;
      }
      if (line.startsWith('event:')) {
        currentEventName = line.slice(6).trim() || 'message';
      } else if (line.startsWith('data:')) {
        currentDataLines.push(line.slice(5).trimStart());
      }
    }
  };

  try {
    while (true) {
      const { done, value } = await readNextChunk();
      if (done) break;
      if (value && value.byteLength > 0) {
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        processLines(lines);
        if (sawTerminal && currentDataLines.length === 0) {
          // If explicit terminal frame arrived, stop reading cleanly
          if (completePayload || buffer.trim() === '') {
            break;
          }
        }
      }
    }

    // Flush final TextDecoder state and any remaining buffered SSE lines
    buffer += decoder.decode();
    if (buffer.length > 0 || currentDataLines.length > 0) {
      const tailLines = buffer.length > 0 ? buffer.split('\n') : [];
      tailLines.push('');
      processLines(tailLines);
    }

    if (!accumulated.trim() && !completePayload) {
      throw new StreamLifecycleError({
        code: 'EMPTY_RESPONSE',
        message: 'The AI returned an empty response. Please click Retry.',
        retryable: true,
        partialContent: accumulated,
      });
    }

    if (requireTerminalEvent && !sawTerminal) {
      throw new StreamLifecycleError({
        code: 'UNEXPECTED_EOF',
        message: accumulated
          ? 'The connection ended before the response finished. Partial output was preserved — click Retry.'
          : 'The connection ended unexpectedly before a response arrived. Please click Retry.',
        retryable: true,
        partialContent: accumulated,
      });
    }

    return {
      content: accumulated,
      completed: sawTerminal || !requireTerminalEvent,
      sawTerminal,
      completePayload,
      lastActivityAt,
    };
  } catch (err) {
    if (err instanceof StreamLifecycleError) {
      throw err;
    }
    if (signal.aborted) {
      throw new StreamLifecycleError({
        code: 'ABORTED',
        message: 'Generation stopped.',
        retryable: false,
        partialContent: accumulated,
      });
    }
    const msg = err instanceof Error ? err.message : 'Stream connection interrupted.';
    throw new StreamLifecycleError({
      code: 'NETWORK_ERROR',
      message: accumulated
        ? `Connection interrupted (${msg}). Partial output was preserved — click Retry.`
        : msg,
      retryable: true,
      partialContent: accumulated,
    });
  } finally {
    try {
      await reader.cancel().catch(() => {});
    } catch {
      // ignore
    }
    try {
      reader.releaseLock();
    } catch {
      // already released
    }
  }
}

function extractTokenText(parsed: Record<string, unknown>): string {
  if (typeof parsed.content === 'string') return parsed.content;
  const candidates = parsed.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined;
  if (Array.isArray(candidates) && typeof candidates[0]?.content?.parts?.[0]?.text === 'string') {
    return candidates[0].content.parts[0].text;
  }
  const choices = parsed.choices as Array<{ delta?: { content?: string } }> | undefined;
  if (Array.isArray(choices) && typeof choices[0]?.delta?.content === 'string') {
    return choices[0].delta.content;
  }
  return '';
}
