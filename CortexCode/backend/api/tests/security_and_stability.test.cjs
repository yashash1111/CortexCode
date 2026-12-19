'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const API_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(API_ROOT, '..', '..');

test('CORS allowlist blocks arbitrary *.vercel.app origins and allows explicit origins', () => {
  const { isOriginAllowed, getAllowedOrigins } = require(path.join(API_ROOT, 'dist/config/cors.js'));
  assert.equal(isOriginAllowed(undefined), true);
  assert.equal(isOriginAllowed('https://cortexcode-frontend.vercel.app'), true);
  assert.equal(isOriginAllowed('https://cortexcode-web.onrender.com'), true);
  assert.equal(isOriginAllowed('https://evil-attacker.vercel.app'), false);
  assert.equal(isOriginAllowed('https://phishing.example.com'), false);
  assert.ok(Array.isArray(getAllowedOrigins()));
});

test('Redis config does not disable TLS certificate verification', () => {
  const redisSrc = fs.readFileSync(path.join(API_ROOT, 'src/config/redis.ts'), 'utf8');
  assert.equal(/rejectUnauthorized\s*:\s*false/.test(redisSrc), false);
  assert.equal(/rejectUnauthorized\s*:\s*true/.test(redisSrc), true);
});

test('Support attachment signing fails closed in production when secret is missing', () => {
  const origEnv = {
    NODE_ENV: process.env.NODE_ENV,
    JWT_SECRET: process.env.JWT_SECRET,
    ENCRYPTION_KEY: process.env.ENCRYPTION_KEY,
    SUPPORT_ATTACHMENT_SECRET: process.env.SUPPORT_ATTACHMENT_SECRET,
  };
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_SECRET;
    delete process.env.ENCRYPTION_KEY;
    delete process.env.SUPPORT_ATTACHMENT_SECRET;

    const svcPath = require.resolve(path.join(API_ROOT, 'dist/modules/support/supportAttachment.service.js'));
    delete require.cache[svcPath];
    const { buildSignedAttachmentUrl } = require(svcPath);
    assert.throws(
      () => buildSignedAttachmentUrl({ attachmentId: 'att_1', userId: 'usr_1', disposition: 'inline' }),
      /not configured in production/i
    );
  } finally {
    process.env.NODE_ENV = origEnv.NODE_ENV;
    if (origEnv.JWT_SECRET !== undefined) process.env.JWT_SECRET = origEnv.JWT_SECRET;
    if (origEnv.ENCRYPTION_KEY !== undefined) process.env.ENCRYPTION_KEY = origEnv.ENCRYPTION_KEY;
    if (origEnv.SUPPORT_ATTACHMENT_SECRET !== undefined) {
      process.env.SUPPORT_ATTACHMENT_SECRET = origEnv.SUPPORT_ATTACHMENT_SECRET;
    }
  }
});

test('Admin OTP service uses HMAC-SHA256 and atomic updateMany verification', () => {
  const src = fs.readFileSync(path.join(API_ROOT, 'src/modules/admin/services/adminOtp.service.ts'), 'utf8');
  assert.equal(src.includes("hmacSha256Hex('admin_otp'"), true);
  assert.equal(src.includes('adminOTPVerification.updateMany'), true);
  assert.equal(src.includes('usedAt: null'), true);
});

test('Auth controller enforces strong password validation on changePassword', () => {
  const src = fs.readFileSync(path.join(API_ROOT, 'src/modules/auth/controllers/auth.controller.ts'), 'utf8');
  const idx = src.indexOf('static async changePassword');
  assert.ok(idx !== -1);
  const block = src.slice(idx, idx + 700);
  assert.equal(block.includes('validatePasswordStrength'), true);
  assert.equal(block.includes('newPassword.length < 6'), false);
});

test('Support controller checks accessToken cookie name (camelCase)', () => {
  const src = fs.readFileSync(path.join(API_ROOT, 'src/modules/support/support.controller.ts'), 'utf8');
  assert.equal(src.includes('cookies?.accessToken'), true);
});

test('GitHub webhook verifies HMAC over rawBody buffer', () => {
  const appSrc = fs.readFileSync(path.join(API_ROOT, 'src/app.ts'), 'utf8');
  const whSrc = fs.readFileSync(path.join(API_ROOT, 'src/modules/github/controllers/webhook.controller.ts'), 'utf8');
  assert.equal(appSrc.includes('.rawBody = buf'), true);
  assert.equal(whSrc.includes('.rawBody'), true);
});

test('BullMQ resume_analysis jobId does not contain forbidden colon character', () => {
  const src = fs.readFileSync(path.join(API_ROOT, 'src/jobs/queues/resume_analysis.queue.ts'), 'utf8');
  assert.equal(src.includes('jobId: `resume:'), false);
  assert.equal(src.includes('jobId: `resume_'), true);
});

test('Socket.IO isolates private user notifications from admin:realtime', () => {
  const src = fs.readFileSync(path.join(API_ROOT, 'src/modules/realtime/socket.service.ts'), 'utf8');
  assert.equal(src.includes('isPrivateUserNotification'), true);
  assert.equal(src.includes("user.role === 'ADMIN'"), true);
});

test('Frontend auth callback has no fake OAuth fallback or hardcoded credentials', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/app/auth/callback/page.tsx'), 'utf8');
  assert.equal(src.includes('OAuthSessionSecret123!'), false);
  assert.equal(src.includes('user@gmail.com'), false);
  assert.equal(src.includes('developer@github.com'), false);
  assert.equal(src.includes('/api/auth/oauth/callback'), false);
  assert.equal(src.includes('checkFirebaseRedirectResult'), true);
  assert.equal(src.includes('loginWithFirebase'), true);
});

test('Frontend support views guard nullable attachment mimeType', () => {
  const userSupport = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/app/support/page.tsx'), 'utf8');
  const adminSupport = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/features/admin/SupportAdminSection.tsx'), 'utf8');
  assert.equal(userSupport.includes("att.mimeType.startsWith('image/')"), false);
  assert.equal(adminSupport.includes("att.mimeType.startsWith('image/')"), false);
});

test('Frontend profile API does not silently fake success on avatar upload/delete failure', () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, 'frontend/src/features/profile/profile.api.ts'), 'utf8');
  assert.equal(src.includes('reader.readAsDataURL(file)'), false);
});

test('Python AI service uses x-goog-api-key header, hmac.compare_digest, and liveness/readiness routes', () => {
  const mainPy = fs.readFileSync(path.join(REPO_ROOT, 'backend/ai-service/app/main.py'), 'utf8');
  const provPy = fs.readFileSync(path.join(REPO_ROOT, 'backend/ai-service/app/providers/provider.py'), 'utf8');
  assert.equal(mainPy.includes('hmac.compare_digest'), true);
  assert.equal(mainPy.includes('/health/live'), true);
  assert.equal(mainPy.includes('/health/ready'), true);
  assert.equal(provPy.includes('x-goog-api-key'), true);
  assert.equal(provPy.includes('?key='), false);
});
