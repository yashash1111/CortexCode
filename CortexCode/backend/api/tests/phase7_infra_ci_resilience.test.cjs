'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const API_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(API_ROOT, '..', '..');
const WORKSPACE_ROOT = path.resolve(REPO_ROOT, '..');

function readRepo(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

test('GitHub Actions CI: least-privilege permissions, disposable Postgres, secret scan, and caching', () => {
  const ci = fs.readFileSync(path.join(WORKSPACE_ROOT, '.github/workflows/ci.yml'), 'utf8');
  assert.equal(ci.includes('contents: read'), true);
  assert.equal(ci.includes('cancel-in-progress: true'), true);
  assert.equal(ci.includes('pgvector/pgvector:pg15'), true);
  assert.equal(ci.includes('bootstrap-db.sh'), true);
  assert.equal(ci.includes('npm audit'), true);
  assert.equal(ci.includes('actions/upload-artifact@v4'), true);
});

test('Startup env validation fails closed in production without leaking secret values', () => {
  const { validateBackendEnvAtStartup } = require(path.join(API_ROOT, 'dist/config/env.js'));
  const orig = { ...process.env };
  try {
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = 'postgresql://postgres:pass@localhost:5432/db';
    process.env.JWT_SECRET = 'short-secret-value-do-not-leak';
    process.env.JWT_REFRESH_SECRET = 'replace_with_secure_random_string';
    process.env.OTP_HMAC_SECRET = '';
    process.env.AI_SERVICE_TOKEN = 'internal-service-token';
    process.env.REDIS_URL = '';

    let thrown = null;
    try {
      validateBackendEnvAtStartup();
    } catch (err) {
      thrown = err;
    }
    assert.ok(thrown instanceof Error);
    assert.match(thrown.message, /Production startup blocked/);
    assert.equal(thrown.message.includes('short-secret-value-do-not-leak'), false);
    assert.equal(thrown.message.includes('internal-service-token'), false);
  } finally {
    process.env = orig;
  }
});

test('Health checks, readiness draining, and graceful shutdown are wired', () => {
  const appTs = readRepo('backend/api/src/app.ts');
  const serverTs = readRepo('backend/api/src/server.ts');

  assert.equal(appTs.includes("app.get('/health/live'"), true);
  assert.equal(appTs.includes("app.get('/health/ready'"), true);
  assert.equal(appTs.includes('if (isDraining)'), true);
  assert.equal(serverTs.includes('markServerDraining()'), true);
  assert.equal(serverTs.includes('shutdownBackgroundWorkers()'), true);
  assert.equal(serverTs.includes('closeSocketServer()'), true);
  assert.equal(serverTs.includes('closeRedisConnection()'), true);
  assert.equal(serverTs.includes('prisma.$disconnect()'), true);
});

test('Dockerfiles use deterministic npm ci and non-root USER node', () => {
  const apiDocker = readRepo('backend/api/Dockerfile');
  const webDocker = readRepo('frontend/Dockerfile');

  for (const df of [apiDocker, webDocker]) {
    assert.equal(df.includes('RUN npm ci'), true);
    assert.equal(df.includes('USER node'), true);
  }
});

test('Disaster recovery runbook documents RPO, RTO, and isolated restore test', () => {
  const dr = readRepo('docs/DISASTER_RECOVERY_RUNBOOK.md');
  assert.equal(dr.includes('RPO'), true);
  assert.equal(dr.includes('RTO'), true);
  assert.equal(dr.includes('pg_restore'), true);
  assert.equal(dr.includes('RESTORE_TEST_DATABASE_URL'), true);
});

test('Startup env validation rejects schemeless AI_SERVICE_URL and staging production leaks', () => {
  const { validateBackendEnvAtStartup } = require('../dist/config/env');
  const prev = { ...process.env };
  const setSafeProd = () => {
    process.env.NODE_ENV = 'production';
    process.env.IS_STAGING = 'true';
    process.env.DATABASE_URL = 'postgresql://user:pass@staging.neon.tech/stagingdb?sslmode=require';
    process.env.REDIS_URL = 'rediss://default:pass@staging.upstash.io:6379';
    process.env.JWT_SECRET = 'a'.repeat(32);
    process.env.JWT_REFRESH_SECRET = 'b'.repeat(32);
    process.env.OTP_HMAC_SECRET = 'c'.repeat(32);
    process.env.SUPPORT_ATTACHMENT_SECRET = 'd'.repeat(32);
    process.env.AI_SERVICE_TOKEN = 'e'.repeat(24);
    process.env.AI_SERVICE_URL = 'https://cortexcode-ai-staging.onrender.com';
    process.env.RAZORPAY_KEY_ID = 'rzp_test_12345';
    process.env.CLIENT_URL = 'https://cortexcode-staging.vercel.app';
    process.env.FIREBASE_PROJECT_ID = 'cortexcode-staging';
  };

  try {
    setSafeProd();
    assert.doesNotThrow(() => validateBackendEnvAtStartup());

    setSafeProd();
    process.env.AI_SERVICE_URL = 'cortexcode-ai:8000';
    assert.throws(() => validateBackendEnvAtStartup(), /AI_SERVICE_URL/);

    setSafeProd();
    process.env.DATABASE_URL = 'postgresql://u:p@tiny-flower-97425620.us-west-2.aws.neon.tech/db';
    assert.throws(() => validateBackendEnvAtStartup(), /DATABASE_URL points to production/);

    setSafeProd();
    process.env.REDIS_URL = 'redis://staging.redis.internal:6379';
    assert.throws(() => validateBackendEnvAtStartup(), /REDIS_URL must use rediss:\/\//);

    setSafeProd();
    process.env.RAZORPAY_KEY_ID = 'rzp_live_12345';
    assert.throws(() => validateBackendEnvAtStartup(), /rzp_test_/);

    setSafeProd();
    process.env.FIREBASE_PROJECT_ID = 'cortexcode-e0352';
    assert.throws(() => validateBackendEnvAtStartup(), /Firebase config must not target production/);

    setSafeProd();
    process.env.FIREBASE_PROJECT_ID = 'cortexcode-staging';
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({ project_id: 'cortexcode-e0352' });
    assert.throws(() => validateBackendEnvAtStartup(), /Firebase config must not target production/);

    setSafeProd();
    delete process.env.CLIENT_URL;
    delete process.env.FRONTEND_URL;
    assert.throws(() => validateBackendEnvAtStartup(), /CLIENT_URL or FRONTEND_URL must be explicitly configured/);

    setSafeProd();
    process.env.CLIENT_URL = 'https://cortexcode-frontend.vercel.app';
    assert.throws(() => validateBackendEnvAtStartup(), /must not target production origins/);
  } finally {
    process.env = prev;
  }
});

test('CORS allowlist strips wildcard origins and excludes production defaults in staging', () => {
  const { getAllowedOrigins, isOriginAllowed } = require('../dist/config/cors');
  const prevAllowed = process.env.ALLOWED_ORIGINS;
  const prevStaging = process.env.IS_STAGING;
  try {
    process.env.IS_STAGING = 'true';
    process.env.ALLOWED_ORIGINS = '*,https://*.vercel.app,https://cortexcode-staging.vercel.app';
    const origins = getAllowedOrigins();
    assert.equal(origins.includes('*'), false);
    assert.equal(origins.includes('https://*.vercel.app'), false);
    assert.equal(origins.includes('https://cortexcode-frontend.vercel.app'), false);
    assert.equal(isOriginAllowed('https://cortexcode-staging.vercel.app'), true);
    assert.equal(isOriginAllowed('https://evil-preview.vercel.app'), false);
  } finally {
    if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = prevAllowed;
    if (prevStaging === undefined) delete process.env.IS_STAGING;
    else process.env.IS_STAGING = prevStaging;
  }
});
