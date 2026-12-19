import { z } from 'zod';

const PLACEHOLDER_SECRETS = new Set([
  '',
  'replace_with_secure_random_string',
  'replace_with_32_byte_hex_or_random_string',
  'replace_with_shared_internal_token',
  'internal-service-token',
  'dev-ai-service-token',
  'development_secret',
  'development_refresh_secret',
  'changeme',
  'secret',
]);

function isWeakOrPlaceholder(val?: string, minLen = 32): boolean {
  const trimmed = (val || '').trim();
  if (!trimmed || PLACEHOLDER_SECRETS.has(trimmed.toLowerCase())) return true;
  return trimmed.length < minLen;
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.string().regex(/^\d+$/).default('3001'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  REDIS_URL: z.string().optional(),
  JWT_SECRET: z.string().min(1, 'JWT_SECRET is required'),
  JWT_REFRESH_SECRET: z.string().min(1, 'JWT_REFRESH_SECRET is required'),
  OTP_HMAC_SECRET: z.string().optional(),
  SUPPORT_ATTACHMENT_SECRET: z.string().optional(),
  AI_SERVICE_TOKEN: z.string().optional(),
  AI_SERVICE_URL: z.string().url().optional().or(z.literal('')),
  CLIENT_URL: z.string().url().optional().or(z.literal('')),
  FRONTEND_URL: z.string().url().optional().or(z.literal('')),
});

export function validateBackendEnvAtStartup(): void {
  const parsed = envSchema.safeParse(process.env);
  const isProd = process.env.NODE_ENV === 'production';

  if (!parsed.success) {
    const issueKeys = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    if (isProd) {
      throw new Error(`[EnvValidation] Invalid production environment configuration (${issueKeys})`);
    }
    console.warn(`[EnvValidation] Non-production environment warning: ${issueKeys}`);
    return;
  }

  if (!isProd) return;

  const missingOrWeak: string[] = [];
  if (isWeakOrPlaceholder(process.env.JWT_SECRET, 32)) missingOrWeak.push('JWT_SECRET');
  if (isWeakOrPlaceholder(process.env.JWT_REFRESH_SECRET, 32)) missingOrWeak.push('JWT_REFRESH_SECRET');
  if (isWeakOrPlaceholder(process.env.OTP_HMAC_SECRET, 32)) missingOrWeak.push('OTP_HMAC_SECRET');
  if (isWeakOrPlaceholder(process.env.SUPPORT_ATTACHMENT_SECRET || process.env.JWT_SECRET, 32)) {
    missingOrWeak.push('SUPPORT_ATTACHMENT_SECRET');
  }
  if (isWeakOrPlaceholder(process.env.AI_SERVICE_TOKEN, 24)) missingOrWeak.push('AI_SERVICE_TOKEN');
  if (!process.env.REDIS_URL || !process.env.REDIS_URL.trim()) missingOrWeak.push('REDIS_URL');

  if (missingOrWeak.length > 0) {
    throw new Error(
      `[EnvValidation] Production startup blocked: missing, weak, or placeholder config for: ${missingOrWeak.join(', ')}`
    );
  }
}
