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
