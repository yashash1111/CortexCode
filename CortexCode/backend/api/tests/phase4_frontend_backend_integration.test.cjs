'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const API_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(API_ROOT, '..', '..');

function readRepo(relPath) {
  return fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

test('Next.js rewrites cover /api/ai, /api/memories, /api/assessments and support INTERNAL_API_URL', () => {
  const nextCfg = readRepo('frontend/next.config.ts');
  assert.equal(nextCfg.includes("source: '/api/ai/:path*'"), true);
  assert.equal(nextCfg.includes("source: '/api/memories'"), true);
  assert.equal(nextCfg.includes("source: '/api/memories/:path*'"), true);
  assert.equal(nextCfg.includes("source: '/api/assessments'"), true);
  assert.equal(nextCfg.includes("source: '/api/assessments/:path*'"), true);
  assert.equal(nextCfg.includes('resolveBackendRewriteUrl'), true);
  const rewriteTarget = readRepo('frontend/src/lib/rewriteTarget.mjs');
  assert.equal(rewriteTarget.includes('INTERNAL_API_URL'), true);
});

test('apiConfig isTrustedApiTarget uses strict URL origin comparison (no prefix bypass)', () => {
  const apiCfg = readRepo('frontend/src/lib/apiConfig.ts');
  assert.equal(apiCfg.includes('baseURL.startsWith('), false);
  assert.equal(apiCfg.includes('new URL(urlStr).origin'), true);
});

test('apiClient 401 retry clears stale Authorization on cookie-only refresh and checks trusted origin', () => {
  const client = readRepo('frontend/src/lib/apiClient.ts');
  assert.equal(client.includes('freshToken || readValidAccessToken()'), false);
  assert.equal(client.includes('delete originalRequest.headers.Authorization'), true);
  assert.equal(client.includes('isTrustedApiTarget(originalRequest.url, originalRequest.baseURL)'), true);
});

test('Frontend workspace & security views use apiClient without hardcoded localhost:3001 or fake password success', () => {
  const codePage = readRepo('frontend/src/app/workspace/[repositoryId]/code/page.tsx');
  const repoLayout = readRepo('frontend/src/app/workspace/[repositoryId]/layout.tsx');
  const secView = readRepo('frontend/src/features/workspace/SecuritySettingsView.tsx');

  for (const src of [codePage, repoLayout, secView]) {
    assert.equal(src.includes("from 'axios'"), false);
    assert.equal(src.includes('localhost:3001'), false);
    assert.equal(src.includes("from '@/lib/apiClient'"), true);
  }
  assert.equal(secView.includes('Password updated successfully for your workspace session.'), false);
});

test('Frontend timeouts are realistic (>= 5s health probe, >= 15s profile API)', () => {
  const profileApi = readRepo('frontend/src/features/profile/profile.api.ts');
  const workspacePage = readRepo('frontend/src/app/workspace/page.tsx');

  assert.equal(profileApi.includes('timeout: 1800'), false);
  assert.equal(profileApi.includes('timeout: 15000'), true);
  assert.equal(workspacePage.includes('AbortSignal.timeout(500)'), false);
  assert.equal(workspacePage.includes('AbortSignal.timeout(5000)'), true);
});

test('MemoryManager, BillingDashboard, Composer, and interview.api handle errors, aborts, and session tokens', () => {
  const memoryMgr = readRepo('frontend/src/features/workspace/MemoryManager.tsx');
  const billing = readRepo('frontend/src/features/billing/BillingDashboard.tsx');
  const composer = readRepo('frontend/src/features/chat/Composer.tsx');
  const interviewApi = readRepo('frontend/src/features/mock-interviews/interview.api.ts');

  assert.equal(memoryMgr.includes('controller.abort()'), true);
  assert.equal(billing.includes('!plansRes.ok || !statusRes.ok'), true);
  assert.equal(composer.includes('AbortSignal.timeout(30000)'), true);
  assert.equal(composer.includes('File Processing Failed'), true);
  assert.equal(interviewApi.includes("sessionStorage.getItem('accessToken')"), true);
});
