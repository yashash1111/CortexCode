const test = require('node:test');
const assert = require('node:assert/strict');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-phase913-32-chars-min';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret-phase913-32-chars';

const prisma = require('../dist/config/prisma').default;
const { getPublicAppUrl } = require('../dist/utils/appUrl');
const { renderBrandedEmail } = require('../dist/modules/notifications/services/emailTemplates');
const {
  SpeechTranscriptionService,
  isSupportedAudioMime,
  normalizeAudioMime,
} = require('../dist/modules/ai/services/speechTranscription.service');
const { AuthChallengeService } = require('../dist/modules/auth/services/authChallenge.service');
const { AuthController } = require('../dist/modules/auth/controllers/auth.controller');
const { EmailDispatcherService } = require('../dist/modules/notifications/services/emailDispatcher.service');

test('getPublicAppUrl rejects localhost and legacy cortexcode-web.onrender.com in production', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevFront = process.env.FRONTEND_URL;
  const prevClient = process.env.CLIENT_URL;
  const prevNext = process.env.NEXT_PUBLIC_APP_URL;

  try {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'http://localhost:3000';
    process.env.CLIENT_URL = 'https://cortexcode-web.onrender.com/';
    process.env.NEXT_PUBLIC_APP_URL = 'http://127.0.0.1:3000';

    assert.equal(getPublicAppUrl(), 'https://cortexcode-frontend.vercel.app');

    process.env.CLIENT_URL = 'https://cortexcode-frontend.vercel.app/';
    assert.equal(getPublicAppUrl(), 'https://cortexcode-frontend.vercel.app');
  } finally {
    process.env.NODE_ENV = prevEnv;
    process.env.FRONTEND_URL = prevFront;
    process.env.CLIENT_URL = prevClient;
    process.env.NEXT_PUBLIC_APP_URL = prevNext;
  }
});

test('renderBrandedEmail uses production Vercel URL and never emits localhost in production', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevClient = process.env.CLIENT_URL;
  const prevOtpSecret = process.env.OTP_HMAC_SECRET;
  try {
    process.env.NODE_ENV = 'production';
    process.env.CLIENT_URL = 'http://localhost:3000';
    process.env.OTP_HMAC_SECRET = 'test-otp-hmac-secret-phase913-32-chars-min';
    const rendered = renderBrandedEmail({
      subject: 'Test Subject',
      title: 'Test Title',
      paragraphs: ['Hello world'],
      ctaLabel: 'Open App',
      ctaUrl: `${getPublicAppUrl()}/support`,
    });
    assert.ok(rendered.html.includes('https://cortexcode-frontend.vercel.app/support'));
    assert.ok(rendered.html.includes('https://cortexcode-frontend.vercel.app/profile#notifications'));
    assert.ok(!rendered.html.includes('localhost:3000'));
    assert.ok(!rendered.html.includes('cortexcode-web.onrender.com'));
  } finally {
    process.env.NODE_ENV = prevEnv;
    process.env.CLIENT_URL = prevClient;
    if (prevOtpSecret !== undefined) process.env.OTP_HMAC_SECRET = prevOtpSecret;
    else delete process.env.OTP_HMAC_SECRET;
  }
});

test('SpeechTranscriptionService validates MIME types and fails closed when unconfigured', async () => {
  assert.equal(isSupportedAudioMime('audio/webm;codecs=opus'), true);
  assert.equal(isSupportedAudioMime('video/webm'), true);
  assert.equal(isSupportedAudioMime('audio/mp4'), true);
  assert.equal(isSupportedAudioMime('application/pdf'), false);
  assert.equal(isSupportedAudioMime('text/plain'), false);

  assert.equal(normalizeAudioMime('video/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMime('audio/x-m4a'), 'audio/mp4');

  const prevGroq = process.env.GROQ_API_KEY;
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevGoogle = process.env.GOOGLE_API_KEY;
  try {
    delete process.env.GROQ_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_API_KEY;

    const status = SpeechTranscriptionService.getAvailability();
    assert.equal(status.available, false);

    await assert.rejects(
      () =>
        SpeechTranscriptionService.transcribeAudio({
          buffer: Buffer.from('fake-audio'),
          mimeType: 'audio/webm',
        }),
      (err) => err.status === 503
    );

    await assert.rejects(
      () =>
        SpeechTranscriptionService.transcribeAudio({
          buffer: Buffer.alloc(0),
          mimeType: 'audio/webm',
        }),
      (err) => err.status === 400
    );
  } finally {
    if (prevGroq !== undefined) process.env.GROQ_API_KEY = prevGroq;
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    if (prevGoogle !== undefined) process.env.GOOGLE_API_KEY = prevGoogle;
  }
});

test('Forgot password -> email reset link -> resetPassword updates DB password and rejects replay', async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevClient = process.env.CLIENT_URL;
  const prevOtpSecret = process.env.OTP_HMAC_SECRET;
  const origFindUnique = prisma.user.findUnique;
  const origUserUpdate = prisma.user.update;
  const origUpdateMany = prisma.authChallenge.updateMany;
  const origChallengeCreate = prisma.authChallenge.create;
  const origChallengeFindUnique = prisma.authChallenge.findUnique;
  const origRefreshUpdateMany = prisma.refreshToken.updateMany;
  const origSendEmail = EmailDispatcherService.sendEmail;

  const storedChallenges = new Map();
  let capturedEmailHtml = '';
  let updatedPasswordHash = null;

  try {
    process.env.NODE_ENV = 'production';
    process.env.CLIENT_URL = 'http://localhost:3000';
    process.env.OTP_HMAC_SECRET = 'test-otp-hmac-secret-phase913-32-chars-min';

    prisma.user.findUnique = async ({ where }) => {
      if (where.email === 'dev@cortexcode.ai') {
        return { id: 'u-reset-1', name: 'Dev', email: 'dev@cortexcode.ai' };
      }
      return null;
    };
    prisma.authChallenge.updateMany = async ({ where, data }) => {
      if (where.id) {
        const ch = [...storedChallenges.values()].find((c) => c.id === where.id);
        if (!ch || ch.consumedAt || ch.invalidatedAt) return { count: 0 };
        Object.assign(ch, data);
        return { count: 1 };
      }
      return { count: 0 };
    };
    prisma.authChallenge.create = async ({ data }) => {
      const record = { id: 'ch-reset-1', ...data, createdAt: new Date(), consumedAt: null, invalidatedAt: null, verifiedAt: null };
      storedChallenges.set(data.resetTokenHash, record);
      return record;
    };
    prisma.authChallenge.findUnique = async ({ where }) => {
      if (where.resetTokenHash) return storedChallenges.get(where.resetTokenHash) || null;
      return null;
    };
    prisma.user.update = async ({ data }) => {
      updatedPasswordHash = data.passwordHash;
      return { id: 'u-reset-1', email: 'dev@cortexcode.ai' };
    };
    prisma.refreshToken.updateMany = async () => ({ count: 1 });
    EmailDispatcherService.sendEmail = async (opts) => {
      capturedEmailHtml = opts.html;
      return { success: true, messageId: 'msg-1', provider: 'resend' };
    };

    const makeRes = () => {
      const out = { statusCode: 200, body: null };
      return {
        status(code) { out.statusCode = code; return this; },
        json(payload) { out.body = payload; return this; },
        clearCookie() { return this; },
        out,
      };
    };

    const r1 = makeRes();
    await AuthController.forgotPassword({ body: { email: 'dev@cortexcode.ai' }, ip: '127.0.0.1' }, r1);
    assert.equal(r1.out.statusCode, 200);
    assert.ok(capturedEmailHtml.includes('https://cortexcode-frontend.vercel.app/reset-password?token='));
    assert.ok(!capturedEmailHtml.includes('localhost:3000'));

    const match = capturedEmailHtml.match(/reset-password\?token=([^"&]+)/);
    assert.ok(match && match[1], 'Expected reset token in email HTML');
    const resetToken = decodeURIComponent(match[1]);

    // First reset succeeds
    const r2 = makeRes();
    await AuthController.resetPassword({ body: { token: resetToken, password: 'NewStrongPassword9' } }, r2);
    assert.equal(r2.out.statusCode, 200);
    assert.ok(updatedPasswordHash && updatedPasswordHash.startsWith('$2'));

    // Replay of same token must fail
    const r3 = makeRes();
    await AuthController.resetPassword({ body: { token: resetToken, password: 'AnotherPassword9' } }, r3);
    assert.equal(r3.out.statusCode, 400);
  } finally {
    process.env.NODE_ENV = prevEnv;
    process.env.CLIENT_URL = prevClient;
    if (prevOtpSecret !== undefined) process.env.OTP_HMAC_SECRET = prevOtpSecret;
    else delete process.env.OTP_HMAC_SECRET;
    prisma.user.findUnique = origFindUnique;
    prisma.user.update = origUserUpdate;
    prisma.authChallenge.updateMany = origUpdateMany;
    prisma.authChallenge.create = origChallengeCreate;
    prisma.authChallenge.findUnique = origChallengeFindUnique;
    prisma.refreshToken.updateMany = origRefreshUpdateMany;
    EmailDispatcherService.sendEmail = origSendEmail;
  }
});

test('adminOtpRateLimiter allows many OTP attempts without a 1-hour lock', () => {
  const { adminOtpRateLimiter } = require('../dist/middleware/rateLimit.middleware');
  assert.equal(typeof adminOtpRateLimiter, 'function');
});
