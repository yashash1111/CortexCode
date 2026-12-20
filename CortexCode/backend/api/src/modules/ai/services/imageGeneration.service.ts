import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import prisma from '../../../config/prisma';
import { getAIConfig, getProviderCredentials } from './aiConfig';
import { AIQuotaService } from './aiQuotaService';
import { redactSecrets } from './secretRedactor';
import { buildImageSpecification, type ImageSpecification } from './imageSpec.service';
import {
  fetchImageBytesAsBase64,
  retrieveRankedReferenceImages,
  type ReferenceImageCandidate,
} from './imageReference.service';

export const GENERATED_IMAGES_DIR = path.resolve(process.cwd(), 'uploads/generated-images');

export interface InputReferenceImage {
  mimeType: string;
  data: string;
  role?: 'edit_base' | 'user_upload' | 'visual_reference';
}

export interface ImageVerificationResult {
  status: 'verified' | 'partial' | 'unverified';
  score: number | null;
  missingElements: string[];
  notes: string;
  attempts: number;
}

export interface GeneratedImageResult {
  url: string;
  dataUrl?: string;
  filename: string;
  mimeType: string;
  provider: string;
  model: string;
  caption?: string;
  prompt: string;
  isGenerated: boolean;
  needsClarification?: boolean;
  clarificationQuestion?: string;
  spec?: ImageSpecification;
  references?: Array<{
    imageUrl: string;
    sourceUrl: string;
    title: string;
    provider: string;
    role: string;
    score?: number;
  }>;
  verification?: ImageVerificationResult;
  latencyMs: number;
}

export interface ImageSearchResultItem {
  title: string;
  url: string;
  thumbUrl: string;
  sourceUrl: string;
}

export class ImageGenerationUnavailableError extends Error {
  status: number;
  details: string[];
  constructor(message: string, details: string[] = [], status: number = 503) {
    super(message);
    this.name = 'ImageGenerationUnavailableError';
    this.status = status;
    this.details = details;
  }
}

type ImageTestOverride = (prompt: string) => Promise<{
  buffer: Buffer;
  mimeType: string;
  provider: string;
  model: string;
  caption?: string;
}>;

let testOverride: ImageTestOverride | null = null;
let customFetchForTests: typeof fetch | null = null;
let geminiImageQuotaZeroUntil = 0;
const GEMINI_QUOTA_ZERO_COOLDOWN_MS = 30 * 60 * 1000;

export function setImageGeneratorOverrideForTests(fn: ImageTestOverride | null) {
  testOverride = fn;
}

export function clearImageGeneratorOverrideForTests() {
  testOverride = null;
}

export function setImageFetchForTests(fn: typeof fetch | null) {
  customFetchForTests = fn;
}

class ImageProviderError extends Error {
  statusCode: number;
  isTimeout: boolean;
  isAuth: boolean;
  isRateLimit: boolean;
  constructor(
    message: string,
    opts: { statusCode?: number; isTimeout?: boolean; isAuth?: boolean; isRateLimit?: boolean } = {}
  ) {
    super(message);
    this.name = 'ImageProviderError';
    this.statusCode = opts.statusCode ?? 503;
    this.isTimeout = Boolean(opts.isTimeout);
    this.isAuth = Boolean(opts.isAuth);
    this.isRateLimit = Boolean(opts.isRateLimit);
  }
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const fetchImpl = customFetchForTests || fetch;
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new ImageProviderError(`Request timed out after ${timeoutMs}ms`, {
        statusCode: 504,
        isTimeout: true,
      });
    }
    throw new ImageProviderError(redactSecrets(err?.message || 'Network request failed'), {
      statusCode: 503,
    });
  } finally {
    clearTimeout(timer);
  }
}

function detectValidImageMimeType(buffer: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (!buffer || buffer.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function extFromMime(mimeType: string): string {
  const m = mimeType.toLowerCase();
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  if (m.includes('webp')) return 'webp';
  return 'png';
}

async function persistImageBuffer(
  buffer: Buffer,
  mimeType: string
): Promise<{ filename: string; url: string; mimeType: string }> {
  const detectedMime = detectValidImageMimeType(buffer);
  if (!detectedMime) {
    throw new ImageProviderError('Provider returned invalid or non-image data', { statusCode: 502 });
  }
  const finalMime = detectedMime || mimeType;
  await fs.promises.mkdir(GENERATED_IMAGES_DIR, { recursive: true });
  const ext = extFromMime(finalMime);
  const filename = `img-${Date.now()}-${crypto.randomBytes(5).toString('hex')}.${ext}`;
  const targetPath = path.join(GENERATED_IMAGES_DIR, filename);
  await fs.promises.writeFile(targetPath, buffer);
  return { filename, url: `/api/images/files/${filename}`, mimeType: finalMime };
}

async function tryGeminiImage(
  apiKey: string,
  prompt: string,
  timeoutMs: number,
  referenceImages: InputReferenceImage[] = []
): Promise<{ buffer: Buffer; mimeType: string; model: string; caption?: string }> {
  const models = ['gemini-3.1-flash-image-preview', 'gemini-2.5-flash-image', 'gemini-3-pro-image-preview'];
  const errors: string[] = [];
  let sawRateLimit = false;
  let sawAuth = false;
  let sawTimeout = false;

  const requestParts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [
    { text: prompt },
    ...referenceImages
      .filter((r) => r && r.mimeType && r.data)
      .slice(0, 3)
      .map((r) => ({ inlineData: { mimeType: r.mimeType, data: r.data } })),
  ];

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    try {
      const resp = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: requestParts }],
            generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
          }),
        },
        timeoutMs
      );

      const json = (await resp.json().catch(() => ({}))) as any;
      if (!resp.ok) {
        const msg = redactSecrets(json?.error?.message || `HTTP ${resp.status}`);
        errors.push(`${model}: ${msg}`);
        if (resp.status === 401 || resp.status === 403) {
          sawAuth = true;
          break;
        }
        if (resp.status === 429) {
          sawRateLimit = true;
          if (msg.includes('limit: 0')) {
            // Free-tier Gemini keys report limit: 0 for all image models; cool down and fall straight to Cloudflare
            geminiImageQuotaZeroUntil = Date.now() + GEMINI_QUOTA_ZERO_COOLDOWN_MS;
            break;
          }
        }
        continue;
      }

      const parts = (json?.candidates?.[0]?.content?.parts || []) as Array<{
        text?: string;
        inlineData?: { mimeType?: string; data?: string };
      }>;
      const imgPart = parts.find((p) => p.inlineData?.data);
      if (imgPart?.inlineData?.data) {
        const mimeType = imgPart.inlineData.mimeType || 'image/png';
        const buffer = Buffer.from(imgPart.inlineData.data, 'base64');
        if (buffer.length > 0) {
          const caption = parts
            .map((p) => p.text)
            .filter(Boolean)
            .join(' ')
            .trim();
          return { buffer, mimeType, model, caption: caption || undefined };
        }
      }
      errors.push(`${model}: returned no image bytes`);
    } catch (err: any) {
      if (err instanceof ImageProviderError && err.isTimeout) {
        sawTimeout = true;
      }
      errors.push(`${model}: ${redactSecrets(err?.message || 'failed')}`);
    }
  }

  throw new ImageProviderError(errors[0] || 'Gemini image generation unavailable', {
    statusCode: sawAuth ? 401 : sawRateLimit ? 429 : sawTimeout ? 504 : 503,
    isAuth: sawAuth,
    isRateLimit: sawRateLimit,
    isTimeout: sawTimeout,
  });
}

async function tryCloudflareImage(
  accountId: string,
  apiToken: string,
  prompt: string,
  timeoutMs: number
): Promise<{ buffer: Buffer; mimeType: string; model: string }> {
  const configuredModel = process.env.CLOUDFLARE_IMAGE_MODEL?.trim();
  const candidateModels = Array.from(
    new Set(
      [
        configuredModel,
        '@cf/black-forest-labs/flux-1-schnell',
        '@cf/bytedance/stable-diffusion-xl-lightning',
        '@cf/stabilityai/stable-diffusion-xl-base-1.0',
      ].filter((m): m is string => Boolean(m))
    )
  );

  const errors: string[] = [];
  let sawAuth = false;
  let sawRateLimit = false;
  let sawTimeout = false;

  for (const model of candidateModels) {
    const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;
    const body =
      model.includes('flux-1-schnell')
        ? { prompt, steps: 4 }
        : { prompt };

    try {
      const resp = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
        },
        timeoutMs
      );

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        let detail = redactSecrets(errText.slice(0, 240));
        try {
          const parsed = JSON.parse(errText) as { errors?: Array<{ message?: string; code?: number }> };
          if (parsed?.errors?.[0]?.message) {
            detail = redactSecrets(parsed.errors[0].message);
          }
        } catch {
          // keep raw snippet
        }
        errors.push(`${model} (${resp.status}): ${detail || `HTTP ${resp.status}`}`);
        if (resp.status === 401 || resp.status === 403) {
          sawAuth = true;
          break;
        }
        if (resp.status === 429) {
          sawRateLimit = true;
          break;
        }
        continue;
      }

      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const json = (await resp.json()) as {
          result?: { image?: string };
          errors?: Array<{ message?: string }>;
        };
        if (json?.result?.image) {
          const buffer = Buffer.from(json.result.image, 'base64');
          const detectedMime = detectValidImageMimeType(buffer);
          if (detectedMime) {
            return { buffer, mimeType: detectedMime, model };
          }
          errors.push(`${model}: decoded JSON image was not a valid PNG/JPEG/WEBP`);
          continue;
        }
        errors.push(`${model}: ${redactSecrets(json?.errors?.[0]?.message || 'returned JSON without image bytes')}`);
        continue;
      }

      const arr = await resp.arrayBuffer();
      const buffer = Buffer.from(arr);
      const detectedMime = detectValidImageMimeType(buffer);
      if (!detectedMime) {
        errors.push(`${model}: returned invalid or empty non-image response`);
        continue;
      }
      return { buffer, mimeType: detectedMime, model };
    } catch (err: any) {
      if (err instanceof ImageProviderError && err.isTimeout) {
        sawTimeout = true;
      }
      errors.push(`${model}: ${redactSecrets(err?.message || 'failed')}`);
    }
  }

  throw new ImageProviderError(errors[0] || 'Cloudflare Workers AI image generation failed', {
    statusCode: sawAuth ? 401 : sawRateLimit ? 429 : sawTimeout ? 504 : 503,
    isAuth: sawAuth,
    isRateLimit: sawRateLimit,
    isTimeout: sawTimeout,
  });
}

function resolveImageProviderOrder(): Array<'gemini' | 'cloudflare'> {
  const imageDefault = (process.env.AI_IMAGE_DEFAULT_PROVIDER || '').trim().toLowerCase();
  const cfg = getAIConfig();
  const cfConfigured = getProviderCredentials('cloudflare').configured;
  if (cfConfigured && Date.now() < geminiImageQuotaZeroUntil && imageDefault !== 'gemini') {
    return ['cloudflare'];
  }
  const primary: 'gemini' | 'cloudflare' =
    imageDefault === 'cloudflare' || (imageDefault !== 'gemini' && cfg.defaultProvider === 'cloudflare')
      ? 'cloudflare'
      : 'gemini';
  const secondary: 'gemini' | 'cloudflare' = primary === 'cloudflare' ? 'gemini' : 'cloudflare';
  return cfg.fallbackEnabled ? [primary, secondary] : [primary];
}

async function verifyGeneratedImageWithVision(
  buffer: Buffer,
  mimeType: string,
  spec: ImageSpecification
): Promise<{ passed: boolean; score: number | null; missingElements: string[]; correctionHint: string | null; notes: string }> {
  const geminiCreds = getProviderCredentials('gemini');
  if (!geminiCreds.configured || !geminiCreds.apiKey) {
    return {
      passed: true,
      score: null,
      missingElements: [],
      correctionHint: null,
      notes: 'Vision verification skipped (Gemini API key unavailable).',
    };
  }

  try {
    const checkPrompt = `You are a strict image QA inspector. Compare the attached image against the user's requirements.
User prompt: "${spec.originalPrompt}"
Primary subject: "${spec.subject}"
Required objects: ${spec.objects.length > 0 ? spec.objects.join(', ') : 'none specified'}
Required colors: ${spec.colors.length > 0 ? spec.colors.join(', ') : 'none specified'}
Mandatory constraints: ${spec.constraints.length > 0 ? spec.constraints.join('; ') : 'none specified'}

Return ONLY valid JSON:
{"passed":boolean,"score":number,"missingElements":string[],"correctionHint":string|null,"notes":string}`;

    const resp = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
        geminiCreds.apiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { text: checkPrompt },
                { inlineData: { mimeType, data: buffer.toString('base64') } },
              ],
            },
          ],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
        }),
      },
      10_000
    );

    if (!resp.ok) {
      return {
        passed: true,
        score: null,
        missingElements: [],
        correctionHint: null,
        notes: `Vision verification unavailable (HTTP ${resp.status}).`,
      };
    }

    const json = (await resp.json()) as any;
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      return {
        passed: true,
        score: null,
        missingElements: [],
        correctionHint: null,
        notes: 'Vision verification returned empty output.',
      };
    }

    const parsed = JSON.parse(text) as {
      passed?: boolean;
      score?: number;
      missingElements?: string[];
      correctionHint?: string | null;
      notes?: string;
    };

    const score = typeof parsed.score === 'number' ? Math.max(0, Math.min(100, Math.round(parsed.score))) : null;
    const missingElements = Array.isArray(parsed.missingElements) ? parsed.missingElements.map(String).filter(Boolean) : [];
    const passed = typeof parsed.passed === 'boolean' ? parsed.passed : missingElements.length === 0;

    return {
      passed,
      score,
      missingElements,
      correctionHint: typeof parsed.correctionHint === 'string' && parsed.correctionHint.trim() ? parsed.correctionHint.trim() : null,
      notes: typeof parsed.notes === 'string' && parsed.notes.trim() ? parsed.notes.trim() : passed ? 'Verified against prompt requirements.' : 'Some requested elements were missing.',
    };
  } catch {
    return {
      passed: true,
      score: null,
      missingElements: [],
      correctionHint: null,
      notes: 'Vision verification timed out or could not complete.',
    };
  }
}

export class ImageGenerationService {
  static async generateImage(params: {
    prompt: string;
    userId?: string;
    workspaceId?: string;
    referenceImages?: InputReferenceImage[];
    previousSpec?: Partial<ImageSpecification> | null;
    excludeUrls?: string[];
  }): Promise<GeneratedImageResult> {
    const start = Date.now();
    await AIQuotaService.enforceUserFairUse(params.userId);

    const userRefs = (params.referenceImages || []).filter((r) => r && r.mimeType && r.data);

    if (testOverride) {
      const out = await testOverride(params.prompt);
      const saved = await persistImageBuffer(out.buffer, out.mimeType);
      return {
        url: saved.url,
        dataUrl: `data:${saved.mimeType};base64,${out.buffer.toString('base64')}`,
        filename: saved.filename,
        mimeType: saved.mimeType,
        provider: out.provider,
        model: out.model,
        caption: out.caption,
        prompt: params.prompt,
        isGenerated: true,
        latencyMs: Date.now() - start,
      };
    }

    const spec = await buildImageSpecification(params.prompt, {
      hasReferenceImages: userRefs.length > 0,
      previousSpec: params.previousSpec,
    });

    if (spec.needsClarification) {
      return {
        url: '',
        filename: '',
        mimeType: 'image/png',
        provider: 'CortexCode Image Spec',
        model: 'clarification',
        prompt: params.prompt,
        isGenerated: false,
        needsClarification: true,
        clarificationQuestion: spec.clarificationQuestion,
        spec,
        latencyMs: Date.now() - start,
      };
    }

    // Explicit reference-image search (clearly distinct from AI generation)
    if (spec.intent === 'reference_search') {
      const candidates = await retrieveRankedReferenceImages(spec.searchQuery || spec.subject, {
        excludeUrls: params.excludeUrls,
        maxResults: 6,
      });
      for (const candidate of candidates) {
        const fetched = await fetchImageBytesAsBase64(candidate.imageUrl);
        if (fetched) {
          return {
            url: fetched.dataUrl,
            dataUrl: fetched.dataUrl,
            filename: 'reference-image.jpg',
            mimeType: fetched.mimeType,
            provider: candidate.provider,
            model: 'Verified Reference Search',
            caption: candidate.title,
            prompt: params.prompt,
            isGenerated: false,
            spec,
            references: [candidate],
            latencyMs: Date.now() - start,
          };
        }
      }
      throw new ImageGenerationUnavailableError(
        `No high-quality reference images found for "${spec.searchQuery || spec.subject}".`,
        [],
        404
      );
    }

    // Real-world subject reference grounding (only when user didn't already upload edit images)
    let retrievedRefs: ReferenceImageCandidate[] = [];
    const combinedRefs: InputReferenceImage[] = [...userRefs];
    if (userRefs.length === 0 && spec.needsRealWorldReference && spec.searchQuery) {
      retrievedRefs = await retrieveRankedReferenceImages(spec.searchQuery, {
        excludeUrls: params.excludeUrls,
        maxResults: 2,
      });
      for (const ref of retrievedRefs.slice(0, 1)) {
        const fetched = await fetchImageBytesAsBase64(ref.imageUrl);
        if (fetched) {
          combinedRefs.push({ mimeType: fetched.mimeType, data: fetched.data, role: 'visual_reference' });
        }
      }
    }

    const cfg = getAIConfig();
    const timeoutMs = Math.max(cfg.timeoutMs, 45_000);
    const providerOrder = resolveImageProviderOrder();

    const runProviderOnce = async (compiledPrompt: string) => {
      const errors: string[] = [];
      const providerErrors: ImageProviderError[] = [];

      for (const provider of providerOrder) {
        if (provider === 'gemini') {
          const geminiCreds = getProviderCredentials('gemini');
          if (!geminiCreds.configured || !geminiCreds.apiKey) {
            errors.push('Gemini: GEMINI_API_KEY not configured');
            continue;
          }
          try {
            const res = await tryGeminiImage(geminiCreds.apiKey, compiledPrompt, timeoutMs, combinedRefs);
            return { ...res, provider: 'gemini' as const };
          } catch (err: any) {
            if (err instanceof ImageProviderError) providerErrors.push(err);
            errors.push(`Gemini: ${redactSecrets(err?.message || 'failed')}`);
          }
        } else {
          const cfCreds = getProviderCredentials('cloudflare');
          if (!cfCreds.configured || !cfCreds.accountId || !cfCreds.apiKey) {
            errors.push('Cloudflare: CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN not configured');
            continue;
          }
          try {
            const res = await tryCloudflareImage(cfCreds.accountId, cfCreds.apiKey, compiledPrompt, timeoutMs);
            return { ...res, provider: 'cloudflare' as const, caption: undefined };
          } catch (err: any) {
            if (err instanceof ImageProviderError) providerErrors.push(err);
            errors.push(`Cloudflare: ${redactSecrets(err?.message || 'failed')}`);
          }
        }
      }

      const joined = errors.join(' | ');
      const isQuotaZero = joined.includes('limit: 0') || joined.includes('Quota exceeded');
      const hasAuthErr = providerErrors.some((e) => e.isAuth);
      const hasRateLimit = providerErrors.some((e) => e.isRateLimit);
      const hasTimeout = providerErrors.some((e) => e.isTimeout);
      const cfUnconfigured = joined.includes('CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN not configured');

      const friendly =
        isQuotaZero && cfUnconfigured
          ? 'Image generation is currently unavailable: the configured Gemini API key has image generation quota limit: 0, and Cloudflare Workers AI is not configured.'
          : `Image generation failed across configured providers (${joined}).`;

      const status = hasAuthErr ? 401 : isQuotaZero || hasRateLimit ? 429 : hasTimeout ? 504 : 503;
      throw new ImageGenerationUnavailableError(friendly, errors, status);
    };

    let attempts = 1;
    let genRes = await runProviderOnce(spec.compiledPrompt);
    let qa = await verifyGeneratedImageWithVision(genRes.buffer, genRes.mimeType, spec);

    // Controlled 1-retry correction if vision QA detects missing required elements
    if (!qa.passed && qa.correctionHint) {
      attempts = 2;
      const correctedPrompt = `${spec.compiledPrompt} CRITICAL CORRECTION: ${qa.correctionHint}`;
      try {
        const retryRes = await runProviderOnce(correctedPrompt);
        const retryQa = await verifyGeneratedImageWithVision(retryRes.buffer, retryRes.mimeType, spec);
        if (retryQa.passed || (retryQa.score ?? 0) >= (qa.score ?? 0)) {
          genRes = retryRes;
          qa = retryQa;
        }
      } catch {
        // Keep first generated output and report partial verification transparently
      }
    }

    const saved = await persistImageBuffer(genRes.buffer, genRes.mimeType);
    const verification: ImageVerificationResult = {
      status: qa.score === null ? 'unverified' : qa.passed ? 'verified' : 'partial',
      score: qa.score,
      missingElements: qa.missingElements,
      notes: qa.notes,
      attempts,
    };

    await prisma.usageLog
      .create({
        data: {
          userId: params.userId || null,
          workspaceId: params.workspaceId || null,
          provider: genRes.provider,
          model: genRes.model,
          requestType: spec.intent === 'edit' ? 'image_edit' : 'image_generation',
          latencyMs: Date.now() - start,
          inputTokens: Math.ceil(spec.compiledPrompt.length / 4),
          outputTokens: 0,
          totalTokens: Math.ceil(spec.compiledPrompt.length / 4),
          estimatedCost: 0,
          status: 'success',
          metadata: {
            spec: {
              intent: spec.intent,
              subject: spec.subject,
              colors: spec.colors,
              constraints: spec.constraints,
            },
            references: retrievedRefs.map((r) => ({ title: r.title, provider: r.provider, sourceUrl: r.sourceUrl })),
            verification,
          } as any,
        },
      })
      .catch(() => {});

    return {
      url: saved.url,
      dataUrl: `data:${saved.mimeType};base64,${genRes.buffer.toString('base64')}`,
      filename: saved.filename,
      mimeType: saved.mimeType,
      provider: genRes.provider,
      model: genRes.model,
      caption: genRes.caption,
      prompt: params.prompt,
      isGenerated: true,
      spec,
      references: retrievedRefs,
      verification,
      latencyMs: Date.now() - start,
    };
  }

  static async recordFeedback(params: {
    userId?: string;
    prompt: string;
    rating: 'up' | 'down';
    notes?: string;
    model?: string;
  }) {
    await prisma.usageLog
      .create({
        data: {
          userId: params.userId || null,
          provider: 'feedback',
          model: params.model || 'image-ai',
          requestType: 'image_feedback',
          latencyMs: 0,
          status: params.rating === 'up' ? 'success' : 'feedback_negative',
          metadata: {
            prompt: params.prompt,
            rating: params.rating,
            notes: params.notes || null,
          } as any,
        },
      })
      .catch(() => {});
  }

  static async searchImages(query: string, limit: number = 6): Promise<ImageSearchResultItem[]> {
    const cleanQuery = query
      .replace(/^(find|search|look\s+up|fetch|show\s+me)\s+(real\s+|stock\s+)?(images?|photos?|pictures?)\s+(of|for|about)\s+/i, '')
      .trim();

    const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
      cleanQuery || query
    )}&gsrlimit=${Math.min(10, limit)}&prop=imageinfo&iiprop=url|mime&iiurlwidth=640&format=json`;

    const resp = await fetch(url, {
      headers: { 'User-Agent': 'CortexCode/1.0 (https://github.com/yashash1111/CortexCode)' },
    });
    if (!resp.ok) {
      throw new ImageGenerationUnavailableError(`Image search failed (HTTP ${resp.status}).`, [], 503);
    }

    const json = (await resp.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            imageinfo?: Array<{ url?: string; thumburl?: string; descriptionurl?: string; mime?: string }>;
          }
        >;
      };
    };

    const pages = Object.values(json?.query?.pages || {});
    return pages
      .map((p) => {
        const info = p.imageinfo?.[0];
        if (!info?.url || !(info.mime || '').startsWith('image/')) return null;
        return {
          title: (p.title || '').replace(/^File:/, ''),
          url: info.url,
          thumbUrl: info.thumburl || info.url,
          sourceUrl: info.descriptionurl || info.url,
        };
      })
      .filter((x): x is ImageSearchResultItem => Boolean(x));
  }
}
