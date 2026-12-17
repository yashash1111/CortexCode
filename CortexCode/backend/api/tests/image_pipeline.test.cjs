const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const {
  detectImageIntent,
  parsePromptDeterministically,
} = require(path.resolve(__dirname, '../dist/modules/ai/services/imageSpec.service.js'));

const {
  ImageGenerationService,
  setImageGeneratorOverrideForTests,
  clearImageGeneratorOverrideForTests,
} = require(path.resolve(__dirname, '../dist/modules/ai/services/imageGeneration.service.js'));

test('parsePromptDeterministically preserves exact colors, style, and constraints without inventing extras', () => {
  const spec = parsePromptDeterministically(
    'Create a minimalist isometric 3D render of a crimson red coffee mug and a silver laptop on a white desk, no text'
  );
  assert.equal(spec.intent, 'generate');
  assert.equal(spec.needsClarification, false);
  assert.ok(spec.colors.includes('crimson'));
  assert.ok(spec.colors.includes('red'));
  assert.ok(spec.colors.includes('silver'));
  assert.ok(spec.colors.includes('white'));
  assert.match(spec.style, /isometric/);
  assert.match(spec.style, /minimalist/);
  assert.ok(spec.constraints.some((c) => /Exclude text/i.test(c)));
});

test('parsePromptDeterministically requests clarification on vague prompts', () => {
  const spec = parsePromptDeterministically('generate an image');
  assert.equal(spec.needsClarification, true);
  assert.ok(spec.clarificationQuestion && spec.clarificationQuestion.length > 10);
});

test('detectImageIntent distinguishes reference search, generation, and multi-turn edits', () => {
  assert.equal(detectImageIntent('find photo of Eiffel Tower', false), 'reference_search');
  assert.equal(detectImageIntent('generate a cyberpunk city in neon blue', false), 'generate');
  assert.equal(detectImageIntent('change the background to sunset', true), 'edit');
});

test('parsePromptDeterministically flags real-world landmarks/products for reference grounding', () => {
  const spec = parsePromptDeterministically('photorealistic view of the Eiffel Tower at dusk');
  assert.equal(spec.needsRealWorldReference, true);
  assert.ok(spec.searchQuery);
});

test('ImageGenerationService generates valid PNG output with override and sets isGenerated=true', async () => {
  const tinyPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    'base64'
  );
  setImageGeneratorOverrideForTests(async (prompt) => ({
    buffer: tinyPng,
    mimeType: 'image/png',
    provider: 'gemini',
    model: 'gemini-3.1-flash-image-preview',
    caption: `Generated for: ${prompt}`,
  }));

  try {
    const res = await ImageGenerationService.generateImage({
      prompt: 'a cobalt blue mechanical keyboard',
    });
    assert.equal(res.isGenerated, true);
    assert.equal(res.provider, 'gemini');
    assert.ok(res.dataUrl && res.dataUrl.startsWith('data:image/png;base64,'));
  } finally {
    clearImageGeneratorOverrideForTests();
  }
});
