import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBackendRewriteUrl } from './rewriteTarget.mjs';

test('resolveBackendRewriteUrl fails closed on Vercel Preview without explicit staging API URL', () => {
  assert.throws(
    () => resolveBackendRewriteUrl({ VERCEL: '1', VERCEL_ENV: 'preview' }),
    /Vercel Preview\/Staging build blocked/
  );
});

test('resolveBackendRewriteUrl blocks Vercel Preview from targeting production API host', () => {
  assert.throws(
    () =>
      resolveBackendRewriteUrl({
        VERCEL: '1',
        VERCEL_ENV: 'preview',
        NEXT_PUBLIC_API_URL: 'https://cortexcode-api-8t3c.onrender.com',
      }),
    /must not target the production API origin/
  );
});

test('resolveBackendRewriteUrl accepts explicit staging URL on Vercel Preview', () => {
  assert.equal(
    resolveBackendRewriteUrl({
      VERCEL: '1',
      VERCEL_ENV: 'preview',
      INTERNAL_API_URL: 'https://cortexcode-api-staging.onrender.com/',
    }),
    'https://cortexcode-api-staging.onrender.com'
  );
});

test('resolveBackendRewriteUrl preserves Production and Local Development behavior', () => {
  assert.equal(
    resolveBackendRewriteUrl({ VERCEL: '1', VERCEL_ENV: 'production' }),
    'https://cortexcode-api-8t3c.onrender.com'
  );
  assert.equal(resolveBackendRewriteUrl({}), 'http://localhost:3001');
});
