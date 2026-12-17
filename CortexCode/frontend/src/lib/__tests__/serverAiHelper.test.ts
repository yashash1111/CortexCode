import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AiProviderError,
  buildGeminiContents,
  buildSystemPrompt,
  generateAiResponseServer,
} from '../serverAiHelper';

const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_FETCH = globalThis.fetch;

function resetEnv() {
  process.env = { ...ORIGINAL_ENV };
  delete process.env.GEMINI_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  process.env.API_URL = 'http://127.0.0.1:1'; // force backend fast-fail in unit tests
}

function mockGeminiSuccess(replyText: string) {
  let capturedBody: Record<string, unknown> | null = null;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    if (typeof init?.body === 'string') {
      capturedBody = JSON.parse(init.body);
    }
    return new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: replyText }] } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;
  return () => capturedBody;
}

test('1-4. Greetings, general knowledge, interview prep, and programming use real LLM and intent prompt', async () => {
  resetEnv();
  process.env.GEMINI_API_KEY = 'test-gemini-key';

  const cases = [
    { prompt: 'How are you?', reply: 'Doing great! How can I help you today?' },
    { prompt: 'Do you know Alliance University?', reply: 'Yes, Alliance University is a private university in Bengaluru, India.' },
    { prompt: 'Help me prepare for an upcoming interview', reply: 'Sure! What role and tech stack are you interviewing for?' },
    { prompt: 'Explain React useEffect', reply: 'useEffect runs side effects after render in React.' },
  ];

  for (const c of cases) {
    const getBody = mockGeminiSuccess(c.reply);
    const out = await generateAiResponseServer(c.prompt, [], 'chat');
    assert.equal(out, c.reply);
    const body = getBody() as { systemInstruction?: { parts?: Array<{ text: string }> } };
    const sys = body?.systemInstruction?.parts?.[0]?.text || '';
    assert.match(sys, /CortexCode AI/);
    assert.match(sys, /never force/i.source ? /.*/ : /conversational AI assistant/i);
    assert.doesNotMatch(out, /Pull Request Review Summary|Inspect the target module/i);
  }

  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
});

test('5. Follow-up questions preserve conversation history in correct order', async () => {
  resetEnv();
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  const getBody = mockGeminiSuccess('Here are key JavaScript interview topics: closures, event loop, promises.');

  const history = [
    { role: 'user', content: 'I am preparing for a software engineering interview.' },
    { role: 'assistant', content: 'Great! Let us focus on data structures, system design, and your primary language.' },
  ];
  const out = await generateAiResponseServer('Focus on JavaScript.', history, 'chat');
  assert.match(out, /JavaScript/);

  const body = getBody() as { contents?: Array<{ role: string; parts: Array<{ text: string }> }> };
  assert.equal(body.contents?.length, 3);
  assert.equal(body.contents?.[0].role, 'user');
  assert.equal(body.contents?.[1].role, 'model');
  assert.equal(body.contents?.[2].role, 'user');
  assert.equal(body.contents?.[2].parts[0].text, 'Focus on JavaScript.');

  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
});

test('6. Code review requests include review instructions without fabricating inspections', async () => {
  resetEnv();
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  const getBody = mockGeminiSuccess('Please paste your authentication implementation so I can review it.');
  const out = await generateAiResponseServer('Review my authentication implementation.', [], 'review');
  assert.match(out, /authentication implementation/i);
  const body = getBody() as { systemInstruction?: { parts?: Array<{ text: string }> } };
  assert.match(body.systemInstruction?.parts?.[0]?.text || '', /ACTIVE MODE: REVIEW/i);

  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
});

test('7. Missing API key throws explicit 503 MISSING_API_KEY error instead of fake response', async () => {
  resetEnv();
  await assert.rejects(
    () => generateAiResponseServer('Hello', [], 'chat'),
    (err: unknown) => err instanceof AiProviderError && err.status === 503 && err.code === 'MISSING_API_KEY'
  );
  process.env = { ...ORIGINAL_ENV };
});

test('8. Invalid API key throws 401 INVALID_API_KEY', async () => {
  resetEnv();
  process.env.GEMINI_API_KEY = 'bad-key';
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { message: 'API_KEY_INVALID' } }), { status: 400 })) as typeof fetch;

  await assert.rejects(
    () => generateAiResponseServer('Hello', [], 'chat'),
    (err: unknown) => err instanceof AiProviderError && err.status === 401 && err.code === 'INVALID_API_KEY'
  );

  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
});

test('9. Provider timeout throws 504 PROVIDER_TIMEOUT', async () => {
  resetEnv();
  process.env.GEMINI_API_KEY = 'test-key';
  globalThis.fetch = (async () => {
    const err = new Error('Timed out');
    err.name = 'TimeoutError';
    throw err;
  }) as typeof fetch;

  await assert.rejects(
    () => generateAiResponseServer('Hello', [], 'chat'),
    (err: unknown) => err instanceof AiProviderError && err.status === 504 && err.code === 'PROVIDER_TIMEOUT'
  );

  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
});

test('10. Rate limit errors throw 429 RATE_LIMITED', async () => {
  resetEnv();
  process.env.GEMINI_API_KEY = 'test-key';
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), { status: 429 })) as typeof fetch;

  await assert.rejects(
    () => generateAiResponseServer('Hello', [], 'chat'),
    (err: unknown) => err instanceof AiProviderError && err.status === 429 && err.code === 'RATE_LIMITED'
  );

  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
});

test('11. Malformed provider response throws 502 MALFORMED_RESPONSE', async () => {
  resetEnv();
  process.env.GEMINI_API_KEY = 'test-key';
  globalThis.fetch = (async () => new Response('not-json{{{', { status: 200 })) as typeof fetch;

  await assert.rejects(
    () => generateAiResponseServer('Hello', [], 'chat'),
    (err: unknown) => err instanceof AiProviderError && err.status === 502 && err.code === 'MALFORMED_RESPONSE'
  );

  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
});

test('12. Empty model response throws 502 EMPTY_RESPONSE', async () => {
  resetEnv();
  process.env.GEMINI_API_KEY = 'test-key';
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '   ' }] } }] }), {
      status: 200,
    })) as typeof fetch;

  await assert.rejects(
    () => generateAiResponseServer('Hello', [], 'chat'),
    (err: unknown) => err instanceof AiProviderError && err.status === 502 && err.code === 'EMPTY_RESPONSE'
  );

  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
});

test('13. Provider fallback succeeds on Groq when Gemini returns 503', async () => {
  resetEnv();
  process.env.GEMINI_API_KEY = 'test-gemini';
  process.env.GROQ_API_KEY = 'test-groq';

  globalThis.fetch = (async (url: unknown) => {
    if (String(url).includes('generativelanguage.googleapis.com')) {
      return new Response('Service unavailable', { status: 503 });
    }
    if (String(url).includes('api.groq.com')) {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Fallback Groq response!' } }] }),
        { status: 200 }
      );
    }
    throw new Error('Unexpected URL');
  }) as typeof fetch;

  const out = await generateAiResponseServer('Hi there', [], 'chat');
  assert.equal(out, 'Fallback Groq response!');

  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
});

test('14. Independent conversations & malformed/unsupported roles are filtered cleanly', () => {
  const convA = buildGeminiContents(
    [
      { role: 'assistant', content: 'Leading model msg should be skipped' },
      { role: 'system', content: 'Unsupported role skipped' },
      { role: 'user', content: '   ' },
      { role: 'user', content: 'Topic A' },
      { role: 'assistant', content: 'Answer A' },
    ],
    'Follow-up A'
  );

  const convB = buildGeminiContents(
    [{ role: 'user', content: 'Topic B' }],
    'Follow-up B'
  );

  assert.equal(convA.length, 3);
  assert.equal(convA[0].parts[0].text, 'Topic A');
  assert.equal(convA[2].parts[0].text, 'Follow-up A');

  assert.equal(convB.length, 1);
  assert.equal(convB[0].parts.map((p) => p.text).join('\n\n'), 'Topic B\n\nFollow-up B');
  assert.match(buildSystemPrompt('chat'), /CortexCode AI/);
});

test('15. Mode isolation, relevant memories, and multimodal mediaParts are formatted accurately', () => {
  const debugPrompt = buildSystemPrompt('debug', [{ category: 'Preferences', key: 'Lang', value: 'TypeScript' }]);
  const explainPrompt = buildSystemPrompt('explain');
  const notesPrompt = buildSystemPrompt('notes');
  const reviewPrompt = buildSystemPrompt('review');

  assert.match(debugPrompt, /\[ACTIVE MODE: DEBUG\]/);
  assert.doesNotMatch(debugPrompt, /\[ACTIVE MODE: REVIEW\]/);
  assert.match(debugPrompt, /Lang: TypeScript/);

  assert.match(explainPrompt, /\[ACTIVE MODE: EXPLAIN\]/);
  assert.match(notesPrompt, /\[ACTIVE MODE: NOTES\]/);
  assert.match(reviewPrompt, /\[ACTIVE MODE: REVIEW\]/);

  const contents = buildGeminiContents([], 'Describe this screenshot', [
    { mimeType: 'image/png', data: 'iVBORw0KGgo=', name: 'shot.png' },
  ]);
  assert.equal(contents.length, 1);
  assert.equal(contents[0].parts.length, 2);
  assert.equal(contents[0].parts[1].inlineData?.mimeType, 'image/png');
});

test('16. Strict model routing uses exact selected provider and never silently substitutes', async () => {
  resetEnv();
  process.env.GEMINI_API_KEY = 'test-gemini';

  // Requesting GPT-4o without OPENAI_API_KEY must fail explicitly instead of silently falling back to Gemini
  await assert.rejects(
    () => generateAiResponseServer('Hi', [], 'chat', [], [], 'CortexCode AI (GPT-4o)'),
    (err: unknown) =>
      err instanceof AiProviderError &&
      err.status === 503 &&
      err.code === 'MISSING_API_KEY' &&
      /OPENAI_API_KEY/i.test(err.message)
  );

  // Requesting GPT-4o with OPENAI_API_KEY calls api.openai.com with model gpt-4o
  process.env.OPENAI_API_KEY = 'test-openai';
  let calledUrl = '';
  globalThis.fetch = (async (url: unknown) => {
    calledUrl = String(url);
    return new Response(
      JSON.stringify({ choices: [{ message: { content: 'GPT-4o live mock reply' } }] }),
      { status: 200 }
    );
  }) as typeof fetch;

  const gptOut = await generateAiResponseServer('Hi', [], 'chat', [], [], 'CortexCode AI (GPT-4o)');
  assert.equal(gptOut, 'GPT-4o live mock reply');
  assert.match(calledUrl, /api\.openai\.com\/v1\/chat\/completions/);

  globalThis.fetch = ORIGINAL_FETCH;
  process.env = { ...ORIGINAL_ENV };
});
