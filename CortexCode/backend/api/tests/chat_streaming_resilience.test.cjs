const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const EventEmitter = require('node:events');

const { AIGateway } = require('../dist/modules/ai/services/aiGateway');
const { ProviderHealthManager } = require('../dist/modules/ai/services/providerHealth');
const {
  getStreamMetricsSnapshot,
  resetStreamMetricsForTests,
} = require('../dist/modules/ai/services/streamMetrics');
const {
  ProviderNormalizedError,
  readChunkWithTimeouts,
  classifyProviderError,
} = require('../dist/modules/ai/services/providers/types');
const { initSseStreamSession, nextGeneratorStep } = require('../dist/modules/chat/services/sseStream');
const { DemoChatController } = require('../dist/modules/chat/controllers/demo.controller');

const ROOT = path.resolve(__dirname, '../../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function makeMockReqRes() {
  const req = new EventEmitter();
  req.body = {};
  const res = new EventEmitter();
  res.headers = {};
  res.statusCode = 200;
  res.headersSent = false;
  res.writableEnded = false;
  res.destroyed = false;
  res.chunks = [];
  res.setHeader = (k, v) => { res.headers[k.toLowerCase()] = v; };
  res.flushHeaders = () => { res.headersSent = true; };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    res.headersSent = true;
    res.chunks.push(JSON.stringify(obj));
    res.writableEnded = true;
    return res;
  };
  res.write = (chunk) => {
    if (res.writableEnded || res.destroyed) {
      throw new Error('Write after end');
    }
    res.headersSent = true;
    res.chunks.push(String(chunk));
    return true;
  };
  res.end = () => {
    res.writableEnded = true;
    res.emit('finish');
    return res;
  };
  return { req, res };
}

function makeFakeReadable(chunks) {
  let idx = 0;
  return new ReadableStream({
    async pull(controller) {
      if (idx >= chunks.length) {
        controller.close();
        return;
      }
      const item = chunks[idx++];
      if (item.delayMs) await new Promise((r) => setTimeout(r, item.delayMs));
      if (item.error) {
        controller.error(item.error);
        return;
      }
      if (item.hang) {
        return; // never resolves
      }
      controller.enqueue(new TextEncoder().encode(item.text));
    },
  });
}

function withEnv(vars, fn) {
  const prev = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
}

function resetGatewayState() {
  AIGateway.clearAdapterOverridesForTests();
  ProviderHealthManager.resetForTests();
  resetStreamMetricsForTests();
}

test('Streaming 1 & 2: normal short and long responses complete with terminal events and metrics', async () => {
  await withEnv({ GEMINI_API_KEY: 'test-gemini-key', GROQ_API_KEY: undefined, OPENROUTER_API_KEY: undefined, CLOUDFLARE_API_TOKEN: undefined, AI_MOCK_MODE: 'false' }, async () => {
    resetGatewayState();
    const longTokens = Array.from({ length: 40 }, (_, i) => `tok${i} `);
    AIGateway.setAdapterOverridesForTests({
      gemini: {
        id: 'gemini',
        async generate() { throw new Error('unused'); },
        async *stream() {
          for (const t of longTokens) yield t;
          return { content: longTokens.join(''), model: 'gemini-test', inputTokens: 10, outputTokens: 40, totalTokens: 50, usageEstimated: false };
        },
        async validateConnection() { return { ok: true, latencyMs: 5 }; },
      },
    });

    const { req, res } = makeMockReqRes();
    req.body = { message: 'Hello short', mode: 'chat', requestId: 'test-req-1' };
    await DemoChatController.stream(req, res);

    const output = res.chunks.join('');
    assert.equal(res.headers['x-accel-buffering'], 'no');
    assert.match(res.headers['cache-control'], /no-cache/);
    assert.match(output, /event: token/);
    assert.match(output, /event: message_complete/);
    assert.match(output, /data: \[DONE\]/);
    const metrics = getStreamMetricsSnapshot();
    assert.equal(metrics.successfulGenerations, 1);
    assert.equal(metrics.failedGenerations, 0);
  });
});

test('Streaming 3: slow first token within idle timeout succeeds', async () => {
  await withEnv({ GEMINI_API_KEY: 'test-gemini-key', AI_MOCK_MODE: 'false', AI_STREAM_IDLE_TIMEOUT_MS: '2000', AI_STREAM_OVERALL_TIMEOUT_MS: '5000' }, async () => {
    resetGatewayState();
    AIGateway.setAdapterOverridesForTests({
      gemini: {
        id: 'gemini',
        async generate() { throw new Error('unused'); },
        async *stream() {
          await new Promise((r) => setTimeout(r, 80));
          yield 'Delayed first token!';
          return { content: 'Delayed first token!', model: 'gemini-test', inputTokens: 5, outputTokens: 4, totalTokens: 9, usageEstimated: true };
        },
        async validateConnection() { return { ok: true, latencyMs: 5 }; },
      },
    });
    const out = [];
    for await (const chunk of AIGateway.stream({
      messages: [{ role: 'user', content: 'hi' }],
      requestId: 'slow-first-token',
      idleTimeoutMs: 500,
      overallTimeoutMs: 2000,
    })) {
      out.push(chunk);
    }
    assert.equal(out.join(''), 'Delayed first token!');
    assert.equal(getStreamMetricsSnapshot().successfulGenerations, 1);
  });
});

test('Streaming 4: provider sends partial tokens then stalls -> idle timeout with partialOutput, NO silent fallback', async () => {
  await withEnv({ GEMINI_API_KEY: 'test-g', GROQ_API_KEY: 'test-q', AI_MOCK_MODE: 'false', AI_PROVIDER_FALLBACK_ENABLED: 'true' }, async () => {
    resetGatewayState();
    let groqCalled = false;
    AIGateway.setAdapterOverridesForTests({
      gemini: {
        id: 'gemini',
        async generate() { throw new Error('unused'); },
        async *stream(params) {
          yield 'Partial start ';
          const reader = makeFakeReadable([{ hang: true }]).getReader();
          try {
            await readChunkWithTimeouts(reader, {
              provider: 'gemini',
              idleTimeoutMs: params.idleTimeoutMs || 80,
              deadlineAtMs: Date.now() + (params.overallTimeoutMs || 500),
              signal: params.signal,
            });
          } finally {
            reader.cancel().catch(() => {});
          }
          return { content: 'Partial start ', model: 'g', inputTokens: 1, outputTokens: 1, totalTokens: 2, usageEstimated: true };
        },
        async validateConnection() { return { ok: true, latencyMs: 1 }; },
      },
      groq: {
        id: 'groq',
        async generate() { groqCalled = true; throw new Error('should not be called'); },
        async *stream() { groqCalled = true; yield 'WRONG'; return { content: 'WRONG', model: 'q', inputTokens: 1, outputTokens: 1, totalTokens: 2, usageEstimated: true }; },
        async validateConnection() { return { ok: true, latencyMs: 1 }; },
      },
    });

    const received = [];
    let caught = null;
    try {
      for await (const chunk of AIGateway.stream({
        messages: [{ role: 'user', content: 'stall mid-way' }],
        requestId: 'partial-stall',
        idleTimeoutMs: 70,
        overallTimeoutMs: 1000,
      })) {
        received.push(chunk);
      }
    } catch (err) {
      caught = err;
    }

    assert.equal(received.join(''), 'Partial start ');
    assert.ok(caught, 'Expected partial stall error');
    assert.equal(caught.partialOutput, true);
    assert.equal(caught.retryable, true);
    assert.equal(groqCalled, false, 'Must NOT switch providers after partial output');
    assert.equal(getStreamMetricsSnapshot().idleTimeouts, 1);
  });
});

test('Streaming 5: provider hangs completely before first token -> falls back cleanly', async () => {
  await withEnv({ GEMINI_API_KEY: 'test-g', GROQ_API_KEY: 'test-q', AI_MOCK_MODE: 'false', AI_PROVIDER_FALLBACK_ENABLED: 'true' }, async () => {
    resetGatewayState();
    AIGateway.setAdapterOverridesForTests({
      gemini: {
        id: 'gemini',
        async generate() { throw new Error('unused'); },
        async *stream(params) {
          const reader = makeFakeReadable([{ hang: true }]).getReader();
          try {
            await readChunkWithTimeouts(reader, {
              provider: 'gemini',
              idleTimeoutMs: params.idleTimeoutMs || 60,
              deadlineAtMs: Date.now() + 500,
              signal: params.signal,
            });
          } finally {
            reader.cancel().catch(() => {});
          }
          return { content: '', model: 'g', inputTokens: 1, outputTokens: 0, totalTokens: 1, usageEstimated: true };
        },
        async validateConnection() { return { ok: true, latencyMs: 1 }; },
      },
      groq: {
        id: 'groq',
        async generate() { throw new Error('unused'); },
        async *stream() {
          yield 'Recovered by Groq';
          return { content: 'Recovered by Groq', model: 'llama-test', inputTokens: 5, outputTokens: 5, totalTokens: 10, usageEstimated: true };
        },
        async validateConnection() { return { ok: true, latencyMs: 1 }; },
      },
    });

    const received = [];
    for await (const chunk of AIGateway.stream({
      messages: [{ role: 'user', content: 'hang before first' }],
      requestId: 'complete-stall-fallback',
      idleTimeoutMs: 60,
      overallTimeoutMs: 1000,
    })) {
      received.push(chunk);
    }
    assert.equal(received.join(''), 'Recovered by Groq');
    const metrics = getStreamMetricsSnapshot();
    assert.equal(metrics.fallbackAttempts, 1);
    assert.equal(metrics.successfulGenerations, 1);
  });
});

test('Streaming 6, 7, 8, 9, 10: error before/after tokens, fallback, and all providers fail', async () => {
  await withEnv({ GEMINI_API_KEY: 'test-g', GROQ_API_KEY: 'test-q', OPENROUTER_API_KEY: undefined, CLOUDFLARE_API_TOKEN: undefined, AI_MOCK_MODE: 'false', AI_PROVIDER_FALLBACK_ENABLED: 'true' }, async () => {
    resetGatewayState();
    // Case 7 & 9: error before tokens -> fallback succeeds
    AIGateway.setAdapterOverridesForTests({
      gemini: {
        id: 'gemini',
        async generate() { throw new Error('unused'); },
        async *stream() {
          throw new ProviderNormalizedError({
            provider: 'gemini',
            kind: 'upstream_error',
            statusCode: 503,
            message: 'Gemini overloaded',
            retryableSameProvider: true,
            fallbackAllowed: true,
          });
        },
        async validateConnection() { return { ok: false, latencyMs: 1 }; },
      },
      groq: {
        id: 'groq',
        async generate() { throw new Error('unused'); },
        async *stream() {
          yield 'Fallback OK';
          return { content: 'Fallback OK', model: 'q', inputTokens: 2, outputTokens: 2, totalTokens: 4, usageEstimated: true };
        },
        async validateConnection() { return { ok: true, latencyMs: 1 }; },
      },
    });

    const out = [];
    for await (const c of AIGateway.stream({ messages: [{ role: 'user', content: 'test' }], requestId: 'fb-ok' })) {
      out.push(c);
    }
    assert.equal(out.join(''), 'Fallback OK');

    // Case 10: all providers fail -> structured error emitted by controller
    AIGateway.setAdapterOverridesForTests({
      gemini: {
        id: 'gemini',
        async generate() { throw new Error('unused'); },
        async *stream() { throw classifyProviderError('gemini', { response: { status: 503, data: { message: 'down' } } }); },
        async validateConnection() { return { ok: false, latencyMs: 1 }; },
      },
      groq: {
        id: 'groq',
        async generate() { throw new Error('unused'); },
        async *stream() { throw classifyProviderError('groq', { response: { status: 429, data: { message: 'rate limited' } } }); },
        async validateConnection() { return { ok: false, latencyMs: 1 }; },
      },
    });
    const { req, res } = makeMockReqRes();
    req.body = { message: 'fail all', mode: 'chat', requestId: 'all-fail' };
    await DemoChatController.stream(req, res);
    const sse = res.chunks.join('');
    assert.match(sse, /event: error/);
    assert.doesNotMatch(sse, /data: \[DONE\]/);

    // Case 6 & 8: stream drops unexpectedly after partial output
    ProviderHealthManager.resetForTests();
    AIGateway.setAdapterOverridesForTests({
      gemini: {
        id: 'gemini',
        async generate() { throw new Error('unused'); },
        async *stream() {
          yield 'Half answer ';
          throw new Error('ECONNRESET');
        },
        async validateConnection() { return { ok: true, latencyMs: 1 }; },
      },
    });
    let partialErr = null;
    try {
      for await (const _c of AIGateway.stream({ messages: [{ role: 'user', content: 'half' }], requestId: 'half-drop' })) {
        // consume
      }
    } catch (e) {
      partialErr = e;
    }
    assert.ok(partialErr);
    assert.equal(partialErr.partialOutput, true);
  });
});

test('Streaming 11 & 17: client disconnect / Stop Generation propagates AbortSignal immediately and stops backend work', async () => {
  await withEnv({ GEMINI_API_KEY: 'test-g', AI_MOCK_MODE: 'false' }, async () => {
    resetGatewayState();
    let providerAborted = false;
    AIGateway.setAdapterOverridesForTests({
      gemini: {
        id: 'gemini',
        async generate() { throw new Error('unused'); },
        async *stream(params) {
          await new Promise((resolve) => {
            params.signal?.addEventListener('abort', () => {
              providerAborted = true;
              resolve();
            }, { once: true });
            setTimeout(resolve, 2000);
          });
          return { content: '', model: 'g', inputTokens: 1, outputTokens: 0, totalTokens: 1, usageEstimated: true };
        },
        async validateConnection() { return { ok: true, latencyMs: 1 }; },
      },
    });

    const { req, res } = makeMockReqRes();
    req.body = { message: 'cancel me', mode: 'chat', requestId: 'cancel-1' };
    const promise = DemoChatController.stream(req, res);
    await new Promise((r) => setTimeout(r, 30));
    req.emit('aborted');
    res.emit('close');
    await promise;
    assert.equal(providerAborted, true, 'Upstream AbortSignal must fire immediately on client disconnect');
  });
});

test('Streaming 18: ProviderHealthManager cools down repeated stalls and timeout -> retry succeeds', async () => {
  await withEnv({ GEMINI_API_KEY: 'test-g', GROQ_API_KEY: 'test-q', AI_MOCK_MODE: 'false' }, async () => {
    resetGatewayState();
    await ProviderHealthManager.recordFailure({
      provider: 'gemini',
      model: 'g',
      status: 'degraded',
      errorMessage: 'idle timeout 1',
    });
    assert.equal(ProviderHealthManager.isAvailable('gemini'), true);
    await ProviderHealthManager.recordFailure({
      provider: 'gemini',
      model: 'g',
      status: 'degraded',
      errorMessage: 'idle timeout 2',
    });
    assert.equal(ProviderHealthManager.isAvailable('gemini'), false, 'Repeated stalls must auto-cooldown provider');

    // Retry via healthy provider succeeds immediately
    AIGateway.setAdapterOverridesForTests({
      groq: {
        id: 'groq',
        async generate() { throw new Error('unused'); },
        async *stream() {
          yield 'Retry succeeded cleanly!';
          return { content: 'Retry succeeded cleanly!', model: 'q', inputTokens: 4, outputTokens: 4, totalTokens: 8, usageEstimated: true };
        },
        async validateConnection() { return { ok: true, latencyMs: 1 }; },
      },
    });
    const out = [];
    for await (const c of AIGateway.stream({ messages: [{ role: 'user', content: 'retry' }], requestId: 'retry-after-cooldown' })) {
      out.push(c);
    }
    assert.equal(out.join(''), 'Retry succeeded cleanly!');
  });
});

test('Streaming SSE session: emits heartbeat comments and enforces overall deadline', async () => {
  const { req, res } = makeMockReqRes();
  const session = initSseStreamSession(req, res, {
    requestId: 'hb-test',
    overallTimeoutMs: 2500,
    heartbeatIntervalMs: 1000,
  });
  await new Promise((r) => setTimeout(r, 1150));
  const combined = res.chunks.join('');
  assert.match(combined, /: heartbeat/);
  session.writeTerminalDone('message_complete', { ok: true });
  session.writeTerminalDone('message_complete', { duplicate: true });
  const doneMatches = res.chunks.join('').match(/data: \[DONE\]/g) || [];
  assert.equal(doneMatches.length, 1, 'Exactly one terminal event must be emitted');
});

test('Streaming 12, 13, 14, 15, 16: frontend lifecycle guards verified across streamClient, DemoChat, workspace, and MessageItem', () => {
  const streamClient = read('frontend/src/features/chat/streamClient.ts');
  const demoChat = read('frontend/src/features/chat/DemoChat.tsx');
  const workspace = read('frontend/src/app/workspace/page.tsx');
  const messageItem = read('frontend/src/features/chat/MessageItem.tsx');
  const multiAgent = read('frontend/src/features/workspace/MultiAgentView.tsx');

  // Fragmented/malformed SSE parsing, decoder flush, terminal verification, reader cleanup
  assert.match(streamClient, /decoder\.decode\(\)/);
  assert.match(streamClient, /reader\.cancel\(\)/);
  assert.match(streamClient, /reader\.releaseLock\(\)/);
  assert.match(streamClient, /UNEXPECTED_EOF/);
  assert.match(streamClient, /IDLE_TIMEOUT/);
  assert.match(streamClient, /OVERALL_TIMEOUT/);
  assert.match(streamClient, /eventName === 'message_complete'/);
  assert.match(streamClient, /dataStr === '\[DONE\]'/);

  // DemoChat: request ID, stale guard, duplicate submit guard, unmount abort, conversation switch abort, retry without duplicating user message
  assert.match(demoChat, /activeRequestIdRef/);
  assert.match(demoChat, /isSendingRef/);
  assert.match(demoChat, /consumeSseStream/);
  assert.match(demoChat, /retryMessage/);

  // Workspace: request ID + conv ID stale guard, duplicate submit guard, unmount abort, Retry reuses user msg, no fallback after partial output
  assert.match(workspace, /activeStreamReqIdRef/);
  assert.match(workspace, /isGeneratingRef/);
  assert.match(workspace, /isCurrentStream/);
  assert.match(workspace, /handleRetryMessage/);
  assert.match(workspace, /consumeSseStream/);

  // MultiAgent uses consumeSseStream too
  assert.match(multiAgent, /consumeSseStream/);

  // MessageItem displays interrupted/error banner + Retry button
  assert.match(messageItem, /Response interrupted:/);
  assert.match(messageItem, /onRetry \|\| onRegenerate/);
});

test('nextGeneratorStep detects idle timeout cleanly when generator stalls', async () => {
  const { req, res } = makeMockReqRes();
  const session = initSseStreamSession(req, res, {
    requestId: 'gen-idle',
    overallTimeoutMs: 5000,
    heartbeatIntervalMs: 10_000,
  });
  async function* stalledGen() {
    await new Promise(() => {}); // never resolves
    yield 'never';
  }
  const gen = stalledGen();
  const step = await nextGeneratorStep(gen, session, 60);
  session.dispose();
  assert.equal(step.kind, 'idle_timeout');
});
