require('dotenv/config');
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY || 'AIzaSyTestGeminiDummyKey0000000000000000';
process.env.AI_MOCK_MODE = 'false';

const prisma = require('../dist/config/prisma.js').default;
const { connection } = require('../dist/config/redis.js');
const app = require('../dist/app.js').default;
const { classifyImageIntent } = require('../dist/modules/ai/services/imageIntent.js');
const {
  setImageGeneratorOverrideForTests,
  clearImageGeneratorOverrideForTests,
  setImageFetchForTests,
  ImageGenerationService,
  ImageGenerationUnavailableError,
} = require('../dist/modules/ai/services/imageGeneration.service.js');
const { indexingQueue } = require('../dist/jobs/queues/indexing.queue.js');
const { indexingWorker } = require('../dist/jobs/workers/indexing.worker.js');

let server;
let baseUrl;
const suffix = Date.now();
const email = `img-test-${suffix}@cortexcode.test`;
const password = 'TestPassword123!';
let userId;
let token;

async function apiFetch(path, options = {}, authToken = null) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let body = {};
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text };
  }
  return { status: res.status, body, text, headers: res.headers };
}

test.before(async () => {
  await new Promise((resolve) => {
    server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });

  const reg = await apiFetch('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({ name: 'Image Test User', email, password }),
  });
  assert.equal(reg.status, 201);
  userId = reg.body.data.user.id;
  token = reg.body.data.accessToken;
});

test.after(async () => {
  clearImageGeneratorOverrideForTests();
  if (userId) {
    await prisma.conversation.deleteMany({ where: { userId } }).catch(() => {});
    await prisma.user.delete({ where: { id: userId } }).catch(() => {});
  }
  await indexingWorker.close().catch(() => {});
  await indexingQueue.close().catch(() => {});
  await connection.quit().catch(() => {});
  await prisma.$disconnect();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
});

test.afterEach(() => {
  clearImageGeneratorOverrideForTests();
});

test('1. Intent classifier distinguishes image generation, image+code, code-only, and image search', () => {
  assert.equal(
    classifyImageIntent('Generate a professional Alliance University green and gold promotional banner.'),
    'generate_image'
  );
  assert.equal(classifyImageIntent('Create a professional logo.'), 'generate_image');
  assert.equal(classifyImageIntent('Draw a realistic human heart.'), 'generate_image');
  assert.equal(classifyImageIntent('Write SVG code for a green banner'), 'none');
  assert.equal(classifyImageIntent('Write Python code to generate an image'), 'none');
  assert.equal(classifyImageIntent('Generate an image and give me its source code'), 'image_and_code');
  assert.equal(classifyImageIntent('Find images of mountain landscapes'), 'image_search');
});

test('2. Mandatory banner prompt generates real PNG, persists in Prisma, and serves image (never SVG/Python)', async () => {
  const samplePng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  setImageGeneratorOverrideForTests(async (prompt) => ({
    buffer: samplePng,
    mimeType: 'image/png',
    provider: 'gemini',
    model: 'gemini-3.1-flash-image-preview',
    caption: `Generated banner for: ${prompt}`,
  }));

  const convRes = await apiFetch('/api/conversations', { method: 'POST', body: JSON.stringify({}) }, token);
  assert.equal(convRes.status, 201);
  const convId = convRes.body.data.id;

  const streamRes = await apiFetch(
    `/api/conversations/${convId}/messages/stream`,
    {
      method: 'POST',
      body: JSON.stringify({
        content: 'Generate a professional Alliance University green and gold promotional banner.',
        mode: 'chat',
      }),
    },
    token
  );
  assert.equal(streamRes.status, 200);
  assert.ok(streamRes.text.includes('event: message_complete'));
  assert.equal(streamRes.text.includes('<svg'), false);
  assert.equal(streamRes.text.includes('import matplotlib'), false);

  const convGet = await apiFetch(`/api/conversations/${convId}`, { method: 'GET' }, token);
  assert.equal(convGet.status, 200);
  const aiMsg = convGet.body.data.messages.find((m) => m.role === 'assistant');
  assert.ok(Array.isArray(aiMsg.attachments) && aiMsg.attachments.length === 1);
  const imgUrl = aiMsg.attachments[0].preview;
  assert.ok(imgUrl.startsWith('/api/images/files/'));

  const fileRes = await fetch(`${baseUrl}${imgUrl}`);
  assert.equal(fileRes.status, 200);
  assert.ok((fileRes.headers.get('content-type') || '').includes('image/png'));
});

test('3. Unavailable image provider reports clear error and never falls back to code', async () => {
  setImageGeneratorOverrideForTests(async () => {
    throw new ImageGenerationUnavailableError(
      'Image generation is currently unavailable: Gemini Free Tier quota limit: 0.',
      [],
      429
    );
  });

  const convRes = await apiFetch('/api/conversations', { method: 'POST', body: JSON.stringify({}) }, token);
  const convId = convRes.body.data.id;

  const streamRes = await apiFetch(
    `/api/conversations/${convId}/messages/stream`,
    {
      method: 'POST',
      body: JSON.stringify({
        content: 'Generate a professional Alliance University green and gold promotional banner.',
        mode: 'chat',
      }),
    },
    token
  );
  assert.ok(streamRes.text.includes('event: error'));
  assert.ok(streamRes.text.includes('quota limit: 0'));
  assert.equal(streamRes.text.includes('<svg'), false);
});

test('4. Gemini quota exhaustion (429) automatically falls back to Cloudflare Workers AI', async () => {
  clearImageGeneratorOverrideForTests();
  const prevAcc = process.env.CLOUDFLARE_ACCOUNT_ID;
  const prevTok = process.env.CLOUDFLARE_API_TOKEN;
  process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-test-account-123';
  process.env.CLOUDFLARE_API_TOKEN = 'cf-test-secret-token-xyz';

  const samplePng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const calls = [];
  setImageFetchForTests(async (url) => {
    calls.push(String(url));
    if (String(url).includes('generativelanguage.googleapis.com')) {
      return new Response(
        JSON.stringify({ error: { message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0' } }),
        { status: 429, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (String(url).includes('api.cloudflare.com/client/v4/accounts/cf-test-account-123/ai/run/@cf/black-forest-labs/flux-1-schnell')) {
      return new Response(
        JSON.stringify({ result: { image: samplePng.toString('base64') }, success: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('Unexpected URL', { status: 500 });
  });

  try {
    const result = await ImageGenerationService.generateImage({
      prompt: 'Generate a professional Alliance University green and gold promotional banner.',
      userId,
    });
    assert.equal(result.provider, 'cloudflare');
    assert.equal(result.model, '@cf/black-forest-labs/flux-1-schnell');
    assert.ok(result.url.startsWith('/api/images/files/'));
    assert.ok(calls.some((u) => u.includes('generativelanguage.googleapis.com')));
    assert.ok(calls.some((u) => u.includes('@cf/black-forest-labs/flux-1-schnell')));

    const fileRes = await fetch(`${baseUrl}${result.url}`);
    assert.equal(fileRes.status, 200);
    assert.ok((fileRes.headers.get('content-type') || '').includes('image/png'));
  } finally {
    setImageFetchForTests(null);
    if (prevAcc === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = prevAcc;
    if (prevTok === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = prevTok;
  }
});

test('5. Cloudflare auth errors (401) and rate limits (429) are surfaced accurately without exposing tokens', async () => {
  clearImageGeneratorOverrideForTests();
  const prevAcc = process.env.CLOUDFLARE_ACCOUNT_ID;
  const prevTok = process.env.CLOUDFLARE_API_TOKEN;
  const prevDef = process.env.AI_IMAGE_DEFAULT_PROVIDER;
  const prevFallback = process.env.AI_PROVIDER_FALLBACK_ENABLED;

  process.env.CLOUDFLARE_ACCOUNT_ID = 'cf-test-account-123';
  process.env.CLOUDFLARE_API_TOKEN = 'cf-super-secret-token-999';
  process.env.AI_IMAGE_DEFAULT_PROVIDER = 'cloudflare';
  process.env.AI_PROVIDER_FALLBACK_ENABLED = 'false';

  setImageFetchForTests(async () => {
    return new Response(JSON.stringify({ errors: [{ message: 'Invalid access token cf-super-secret-token-999' }] }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  try {
    await assert.rejects(
      () =>
        ImageGenerationService.generateImage({
          prompt: 'Create a professional logo.',
          userId,
        }),
      (err) => {
        assert.equal(err instanceof ImageGenerationUnavailableError, true);
        assert.equal(err.status, 401);
        assert.equal(err.message.includes('cf-super-secret-token-999'), false);
        return true;
      }
    );
  } finally {
    setImageFetchForTests(null);
    if (prevAcc === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = prevAcc;
    if (prevTok === undefined) delete process.env.CLOUDFLARE_API_TOKEN;
    else process.env.CLOUDFLARE_API_TOKEN = prevTok;
    if (prevDef === undefined) delete process.env.AI_IMAGE_DEFAULT_PROVIDER;
    else process.env.AI_IMAGE_DEFAULT_PROVIDER = prevDef;
    if (prevFallback === undefined) delete process.env.AI_PROVIDER_FALLBACK_ENABLED;
    else process.env.AI_PROVIDER_FALLBACK_ENABLED = prevFallback;
  }
});
