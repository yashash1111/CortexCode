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

test('AI service & Express client: no hardcoded internal-service-token fallback and production fail-closed', () => {
  const pyCfg = readRepo('backend/ai-service/app/core/config.py');
  const pyMain = readRepo('backend/ai-service/app/main.py');
  const aiClient = readRepo('backend/api/src/modules/ai/services/ai.client.ts');

  assert.equal(pyCfg.includes('AI_SERVICE_TOKEN: str = ""'), true);
  assert.equal(pyCfg.includes('is_valid_service_token'), true);
  assert.equal(pyCfg.includes('len(cleaned) < 24'), true);
  assert.equal(pyMain.includes('is_valid_service_token'), true);
  assert.equal(pyMain.includes('MAX_CONCURRENT_AI_JOBS'), true);
  assert.equal(aiClient.includes("process.env.AI_SERVICE_TOKEN || 'internal-service-token'"), false);
  assert.equal(aiClient.includes('assertTokenConfigured'), true);
});

test('FastAPI Pydantic schemas enforce strict roles, bounds, and prompt limits', () => {
  const modelsPy = readRepo('backend/ai-service/app/schemas/models.py');
  const endpointsPy = readRepo('backend/ai-service/app/api/endpoints.py');

  assert.equal(modelsPy.includes('Literal["system", "user", "assistant", "model"]'), true);
  assert.equal(modelsPy.includes('ge=0.0, le=2.0'), true);
  assert.equal(modelsPy.includes('ge=1, le=3072'), true);
  assert.equal(modelsPy.includes('250_000'), true);
  assert.equal(endpointsPy.includes('Literal["pdf", "md", "markdown"]'), true);
  assert.equal(endpointsPy.includes('chunk_overlap >= self.chunk_size'), true);
});

test('Providers: valid Gemini models, bool/zero vector rejection, no post-output stream fallback', () => {
  const provPy = readRepo('backend/ai-service/app/providers/provider.py');
  const gatewayTs = readRepo('backend/api/src/modules/ai/services/aiGateway.ts');
  const geminiTs = readRepo('backend/api/src/modules/ai/services/providers/geminiAdapter.ts');

  assert.equal(provPy.includes('gemini-3.5-flash'), false);
  assert.equal(provPy.includes('text-embedding-004'), false);
  assert.equal(provPy.includes('not isinstance(v, bool)'), true);
  assert.equal(provPy.includes('All-zero embedding vector'), true);
  assert.equal(provPy.includes('if not yielded:'), true);

  assert.equal(gatewayTs.includes('if (yieldedText.length > 0)'), true);
  assert.equal(gatewayTs.includes('Preserve the latest message first'), true);
  assert.equal(geminiTs.includes('gemini-3.5-flash-lite'), false);
  assert.equal(geminiTs.includes('?key='), false);
});

test('Parsing, RAG, Redactor, and Quotas: PDF limits, injection fencing, recursion guard, secret redaction', () => {
  const docPy = readRepo('backend/ai-service/app/parsing/doc_chunker.py');
  const codePy = readRepo('backend/ai-service/app/parsing/code_parser.py');
  const ctxPy = readRepo('backend/ai-service/app/rag/context_builder.py');
  const guardTs = readRepo('backend/api/src/shared/utils/promptGuard.ts');
  const redactorTs = readRepo('backend/api/src/modules/ai/services/secretRedactor.ts');
  const quotaTs = readRepo('backend/api/src/modules/ai/services/aiQuotaService.ts');

  assert.equal(docPy.includes('validate=True'), true);
  assert.equal(docPy.includes('is_encrypted'), true);
  assert.equal(docPy.includes('MAX_PDF_PAGES'), true);
  assert.equal(codePy.includes('depth > 150'), true);
  assert.equal(codePy.includes('parser_warning'), true);
  assert.equal(ctxPy.includes('<untrusted_source'), true);
  assert.equal(ctxPy.includes('MAX_CONTEXT_CHARS'), true);
  assert.equal(guardTs.includes('[ESCAPED END UNTRUSTED CONTEXT]'), true);
  assert.equal(redactorTs.includes('github_pat_'), true);
  assert.equal(redactorTs.includes('AKIA'), true);
  assert.equal(quotaTs.includes("notIn: ['rate_limited', 'error']"), true);
});
