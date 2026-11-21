import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import prisma from '../../../config/prisma';
import { getAIConfig, getProviderCredentials } from './aiConfig';
import { AIQuotaService } from './aiQuotaService';
import { redactSecrets } from './secretRedactor';

export const GENERATED_IMAGES_DIR = path.resolve(process.cwd(), 'uploads/generated-images');

export interface GeneratedImageResult {
  url: string;
  filename: string;
  mimeType: string;
  provider: string;
  model: string;
  caption?: string;
  prompt: string;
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

function persistImageBuffer(buffer: Buffer, mimeType: string): { filename: string; url: string; mimeType: string } {
  const detectedMime = detectValidImageMimeType(buffer);
  if (!detectedMime) {
    throw new ImageProviderError('Provider returned invalid or non-image data', { statusCode: 502 });
  }
  const finalMime = detectedMime || mimeType;
  fs.mkdirSync(GENERATED_IMAGES_DIR, { recursive: true });
  const ext = extFromMime(finalMime);
  const filename = `img-${Date.now()}-${crypto.randomBytes(5).toString('hex')}.${ext}`;
  const targetPath = path.join(GENERATED_IMAGES_DIR, filename);
  fs.writeFileSync(targetPath, buffer);
  return { filename, url: `/api/images/files/${filename}`, mimeType: finalMime };
}

async function tryGeminiImage(
  apiKey: string,
  prompt: string,
  timeoutMs: number
): Promise<{ buffer: Buffer; mimeType: string; model: string; caption?: string }> {
  const models = ['gemini-3.1-flash-image-preview', 'gemini-2.5-flash-image', 'gemini-3-pro-image-preview'];
  const errors: string[] = [];
  let sawRateLimit = false;
  let sawAuth = false;
  let sawTimeout = false;

  for (const model of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    try {
      const resp = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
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
        if (resp.status === 429) sawRateLimit = true;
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
  const primary: 'gemini' | 'cloudflare' =
    imageDefault === 'cloudflare' || (imageDefault !== 'gemini' && cfg.defaultProvider === 'cloudflare')
      ? 'cloudflare'
      : 'gemini';
  const secondary: 'gemini' | 'cloudflare' = primary === 'cloudflare' ? 'gemini' : 'cloudflare';
  return cfg.fallbackEnabled ? [primary, secondary] : [primary];
}

export class ImageGenerationService {
  static async generateImage(params: {
    prompt: string;
    userId?: string;
    workspaceId?: string;
  }): Promise<GeneratedImageResult> {
    const start = Date.now();
    await AIQuotaService.enforceUserFairUse(params.userId);

    if (testOverride) {
      const out = await testOverride(params.prompt);
      const saved = persistImageBuffer(out.buffer, out.mimeType);
      return {
        url: saved.url,
        filename: saved.filename,
        mimeType: out.mimeType,
        provider: out.provider,
        model: out.model,
        caption: out.caption,
        prompt: params.prompt,
        latencyMs: Date.now() - start,
      };
    }

    const cfg = getAIConfig();
    const timeoutMs = Math.max(cfg.timeoutMs, 45_000);
    const providerOrder = resolveImageProviderOrder();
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
          const res = await tryGeminiImage(geminiCreds.apiKey, params.prompt, timeoutMs);
          const saved = persistImageBuffer(res.buffer, res.mimeType);
          await prisma.usageLog
            .create({
              data: {
                userId: params.userId || null,
                workspaceId: params.workspaceId || null,
                provider: 'gemini',
                model: res.model,
                requestType: 'image_generation',
                latencyMs: Date.now() - start,
                inputTokens: Math.ceil(params.prompt.length / 4),
                outputTokens: 0,
                totalTokens: Math.ceil(params.prompt.length / 4),
                estimatedCost: 0,
                status: 'success',
              },
            })
            .catch(() => {});

          return {
            url: saved.url,
            filename: saved.filename,
            mimeType: res.mimeType,
            provider: 'gemini',
            model: res.model,
            caption: res.caption,
            prompt: params.prompt,
            latencyMs: Date.now() - start,
          };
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
          const res = await tryCloudflareImage(cfCreds.accountId, cfCreds.apiKey, params.prompt, timeoutMs);
          const saved = persistImageBuffer(res.buffer, res.mimeType);
          await prisma.usageLog
            .create({
              data: {
                userId: params.userId || null,
                workspaceId: params.workspaceId || null,
                provider: 'cloudflare',
                model: res.model,
                requestType: 'image_generation',
                latencyMs: Date.now() - start,
                inputTokens: Math.ceil(params.prompt.length / 4),
                outputTokens: 0,
                totalTokens: Math.ceil(params.prompt.length / 4),
                estimatedCost: 0,
                status: 'success',
              },
            })
            .catch(() => {});

          return {
            url: saved.url,
            filename: saved.filename,
            mimeType: res.mimeType,
            provider: 'cloudflare',
            model: res.model,
            prompt: params.prompt,
            latencyMs: Date.now() - start,
          };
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
        ? 'Image generation is currently unavailable: the configured Gemini API key is on Free Tier with image generation quota limit: 0, and Cloudflare Workers AI is not configured. Enable billing on your Gemini API key or add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in backend/.env.'
        : `Image generation failed across configured providers (${joined}).`;

    const status = hasAuthErr ? 401 : isQuotaZero || hasRateLimit ? 429 : hasTimeout ? 504 : 503;
    throw new ImageGenerationUnavailableError(friendly, errors, status);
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
