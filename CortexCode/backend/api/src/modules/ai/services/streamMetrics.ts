export interface StreamMetricsSnapshot {
  successfulGenerations: number;
  failedGenerations: number;
  idleTimeouts: number;
  overallTimeouts: number;
  clientCancellations: number;
  providerFailures: number;
  fallbackAttempts: number;
  avgFirstTokenLatencyMs: number;
  avgGenerationLatencyMs: number;
  firstTokenSamples: number;
  generationSamples: number;
}

const state = {
  successfulGenerations: 0,
  failedGenerations: 0,
  idleTimeouts: 0,
  overallTimeouts: 0,
  clientCancellations: 0,
  providerFailures: 0,
  fallbackAttempts: 0,
  firstTokenLatencySumMs: 0,
  firstTokenSamples: 0,
  generationLatencySumMs: 0,
  generationSamples: 0,
};

export function recordStreamSuccess(params: {
  firstTokenLatencyMs?: number | null;
  totalDurationMs: number;
}) {
  state.successfulGenerations += 1;
  if (typeof params.firstTokenLatencyMs === 'number' && Number.isFinite(params.firstTokenLatencyMs)) {
    state.firstTokenLatencySumMs += Math.max(0, params.firstTokenLatencyMs);
    state.firstTokenSamples += 1;
  }
  if (Number.isFinite(params.totalDurationMs)) {
    state.generationLatencySumMs += Math.max(0, params.totalDurationMs);
    state.generationSamples += 1;
  }
}

export function recordStreamFailure(reason?: 'idle_timeout' | 'overall_timeout' | 'client_aborted' | 'provider_error' | 'unknown') {
  if (reason === 'client_aborted') {
    state.clientCancellations += 1;
    return;
  }
  state.failedGenerations += 1;
  if (reason === 'idle_timeout') state.idleTimeouts += 1;
  else if (reason === 'overall_timeout') state.overallTimeouts += 1;
  else if (reason === 'provider_error') state.providerFailures += 1;
}

export function recordProviderFailureMetric() {
  state.providerFailures += 1;
}

export function recordFallbackAttemptMetric() {
  state.fallbackAttempts += 1;
}

export function getStreamMetricsSnapshot(): StreamMetricsSnapshot {
  return {
    successfulGenerations: state.successfulGenerations,
    failedGenerations: state.failedGenerations,
    idleTimeouts: state.idleTimeouts,
    overallTimeouts: state.overallTimeouts,
    clientCancellations: state.clientCancellations,
    providerFailures: state.providerFailures,
    fallbackAttempts: state.fallbackAttempts,
    avgFirstTokenLatencyMs:
      state.firstTokenSamples > 0 ? Math.round(state.firstTokenLatencySumMs / state.firstTokenSamples) : 0,
    avgGenerationLatencyMs:
      state.generationSamples > 0 ? Math.round(state.generationLatencySumMs / state.generationSamples) : 0,
    firstTokenSamples: state.firstTokenSamples,
    generationSamples: state.generationSamples,
  };
}

export function resetStreamMetricsForTests() {
  state.successfulGenerations = 0;
  state.failedGenerations = 0;
  state.idleTimeouts = 0;
  state.overallTimeouts = 0;
  state.clientCancellations = 0;
  state.providerFailures = 0;
  state.fallbackAttempts = 0;
  state.firstTokenLatencySumMs = 0;
  state.firstTokenSamples = 0;
  state.generationLatencySumMs = 0;
  state.generationSamples = 0;
}

export interface StreamLogFields {
  event: string;
  requestId: string;
  conversationId?: string;
  provider?: string;
  model?: string;
  ttftMs?: number | null;
  maxInterTokenMs?: number;
  totalDurationMs?: number;
  lastActivityAgoMs?: number;
  outputTokens?: number;
  fallbackCount?: number;
  status?: string;
  reason?: string;
  partialOutput?: boolean;
}

/**
 * Emits a structured, secret-free JSON log line for AI stream observability.
 * Never include API keys, auth tokens, or private user content in fields.
 */
export function logStreamEvent(fields: StreamLogFields) {
  const payload = {
    ts: new Date().toISOString(),
    component: 'ai_stream',
    ...fields,
  };
  if (fields.status === 'error' || fields.event === 'stream_error' || fields.event === 'stream_timeout') {
    console.warn(JSON.stringify(payload));
  } else {
    console.info(JSON.stringify(payload));
  }
}
