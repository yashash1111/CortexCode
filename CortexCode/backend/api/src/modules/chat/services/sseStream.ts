import { Request, Response } from 'express';

export interface SseStreamSession {
  requestId: string;
  signal: AbortSignal;
  isClosed: () => boolean;
  isDisconnected: () => boolean;
  isTimedOut: () => boolean;
  writeEvent: (event: string, data: unknown) => boolean;
  writeData: (data: unknown) => boolean;
  writeComment: (comment: string) => boolean;
  writeTerminalError: (payload: {
    code: string;
    message: string;
    retryable?: boolean;
    partialOutput?: boolean;
  }) => void;
  writeTerminalDone: (event?: string, payload?: unknown) => void;
  end: () => void;
  dispose: () => void;
  onAbort: Promise<'aborted'>;
}

/**
 * Creates a managed SSE streaming session with:
 * - Immediate client disconnect detection (`req.on('aborted')` + `res.on('close')`)
 * - Server-side AbortController & hard overall generation deadline
 * - Lightweight SSE heartbeat comments to prevent proxy idle closure
 * - Proxy-safe headers (`X-Accel-Buffering: no`, `Cache-Control: no-cache, no-transform`)
 * - Guaranteed single terminal event (completion OR structured error)
 * - Safe write guards so closed/destroyed responses are never written to
 */
export function initSseStreamSession(
  req: Request,
  res: Response,
  opts: {
    requestId: string;
    overallTimeoutMs?: number;
    heartbeatIntervalMs?: number;
  }
): SseStreamSession {
  const overallTimeoutMs = Math.max(2000, opts.overallTimeoutMs ?? 90_000);
  const heartbeatIntervalMs = Math.max(1000, opts.heartbeatIntervalMs ?? 15_000);

  const abortController = new AbortController();
  let clientDisconnected = false;
  let timedOut = false;
  let terminalSent = false;
  let disposed = false;

  let resolveAbort: (() => void) | null = null;
  const onAbort = new Promise<'aborted'>((resolve) => {
    resolveAbort = () => resolve('aborted');
  });

  const triggerAbort = (reason: 'disconnect' | 'timeout') => {
    if (reason === 'disconnect') clientDisconnected = true;
    else timedOut = true;
    if (!abortController.signal.aborted) {
      abortController.abort(new Error(reason === 'timeout' ? 'overall_timeout' : 'client_aborted'));
    }
    resolveAbort?.();
  };

  const handleClose = () => {
    if (!res.writableEnded) {
      triggerAbort('disconnect');
    }
  };
  const handleReqAborted = () => {
    if (!res.writableEnded) {
      triggerAbort('disconnect');
    }
  };

  res.on('close', handleClose);
  req.on('aborted', handleReqAborted);

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  const isClosed = () => res.writableEnded || res.destroyed || clientDisconnected;

  const safeWrite = (chunk: string): boolean => {
    if (isClosed()) return false;
    try {
      res.write(chunk);
      return true;
    } catch {
      triggerAbort('disconnect');
      return false;
    }
  };

  const heartbeatTimer = setInterval(() => {
    if (isClosed() || terminalSent) return;
    safeWrite(': heartbeat\n\n');
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  const deadlineTimer = setTimeout(() => {
    if (isClosed() || terminalSent) return;
    triggerAbort('timeout');
  }, overallTimeoutMs);
  deadlineTimer.unref?.();

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    clearInterval(heartbeatTimer);
    clearTimeout(deadlineTimer);
    res.off('close', handleClose);
    req.off('aborted', handleReqAborted);
  };

  const end = () => {
    dispose();
    if (!res.writableEnded && !res.destroyed) {
      try {
        res.end();
      } catch {
        // already closed
      }
    }
  };

  return {
    requestId: opts.requestId,
    signal: abortController.signal,
    isClosed,
    isDisconnected: () => clientDisconnected,
    isTimedOut: () => timedOut,
    onAbort,
    writeEvent(event: string, data: unknown) {
      if (terminalSent) return false;
      return safeWrite(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    writeData(data: unknown) {
      if (terminalSent) return false;
      return safeWrite(`data: ${JSON.stringify(data)}\n\n`);
    },
    writeComment(comment: string) {
      return safeWrite(`: ${comment.replace(/\r?\n/g, ' ')}\n\n`);
    },
    writeTerminalError(payload) {
      if (terminalSent || isClosed()) {
        end();
        return;
      }
      terminalSent = true;
      safeWrite(
        `event: error\ndata: ${JSON.stringify({
          requestId: opts.requestId,
          code: payload.code,
          message: payload.message,
          retryable: payload.retryable ?? true,
          partialOutput: Boolean(payload.partialOutput),
        })}\n\n`
      );
      end();
    },
    writeTerminalDone(event, payload) {
      if (terminalSent || isClosed()) {
        end();
        return;
      }
      terminalSent = true;
      if (event) {
        safeWrite(`event: ${event}\ndata: ${JSON.stringify(payload ?? {})}\n\n`);
      }
      safeWrite('data: [DONE]\n\n');
      end();
    },
    end,
    dispose,
  };
}

/**
 * Races an async generator step against the SSE session's abort/deadline signal
 * AND a local idle timeout so no hung generator can keep a request open forever.
 */
export async function nextGeneratorStep<T, R>(
  gen: AsyncGenerator<T, R, unknown>,
  session: SseStreamSession,
  idleTimeoutMs: number
): Promise<
  | { kind: 'step'; result: IteratorResult<T, R> }
  | { kind: 'aborted' }
  | { kind: 'idle_timeout' }
> {
  if (session.signal.aborted) {
    return { kind: 'aborted' };
  }
  let idleTimer: NodeJS.Timeout | null = null;
  try {
    const idlePromise = new Promise<{ kind: 'idle_timeout' }>((resolve) => {
      idleTimer = setTimeout(() => resolve({ kind: 'idle_timeout' }), idleTimeoutMs);
    });
    return await Promise.race([
      gen.next().then((result) => ({ kind: 'step' as const, result })),
      session.onAbort.then(() => ({ kind: 'aborted' as const })),
      idlePromise,
    ]);
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
  }
}
