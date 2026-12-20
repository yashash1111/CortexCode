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
  AI_SERVICE_URL: z
    .string()
    .refine((v) => !v || /^https?:\/\//i.test(v), 'AI_SERVICE_URL must include http:// or https:// scheme')
    .pipe(z.string().url())
    .optional()
    .or(z.literal('')),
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

  const isStaging =
    process.env.IS_STAGING === 'true' ||
    (process.env.APP_ENV || '').trim().toLowerCase() === 'staging' ||
    (process.env.ENVIRONMENT || '').trim().toLowerCase() === 'staging';

  if (isStaging) {
    const dbUrl = process.env.DATABASE_URL || '';
    if (/ep-royal-mud-bfjittfa|tiny-flower-97425620|old-sunset-82467672/i.test(dbUrl)) {
      throw new Error('[EnvValidation] Staging startup blocked: DATABASE_URL points to production/rollback database.');
    }
    if (!/^rediss:\/\//i.test((process.env.REDIS_URL || '').trim())) {
      throw new Error('[EnvValidation] Staging startup blocked: REDIS_URL must use rediss:// TLS.');
    }
    if (/^rzp_live_/i.test((process.env.RAZORPAY_KEY_ID || '').trim())) {
      throw new Error('[EnvValidation] Staging startup blocked: RAZORPAY_KEY_ID must use test mode (rzp_test_*).');
    }
    const clientOrigins = `${process.env.CLIENT_URL || ''} ${process.env.FRONTEND_URL || ''}`.trim();
    if (!clientOrigins) {
      throw new Error('[EnvValidation] Staging startup blocked: CLIENT_URL or FRONTEND_URL must be explicitly configured.');
    }
    if (/cortexcode-api-8t3c\.onrender\.com|cortexcode-frontend\.vercel\.app|cortexcode-web\.onrender\.com/i.test(clientOrigins)) {
      throw new Error('[EnvValidation] Staging startup blocked: CLIENT_URL/FRONTEND_URL must not target production origins.');
    }
    let jsonProjectId = '';
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      try {
        const parsedSa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON) as { project_id?: string };
        jsonProjectId = parsedSa?.project_id || '';
      } catch {
        throw new Error('[EnvValidation] Staging startup blocked: FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.');
      }
    }
    const fbProject = `${process.env.FIREBASE_PROJECT_ID || ''} ${jsonProjectId}`;
    if (/cortexcode-e0352/i.test(fbProject)) {
      throw new Error('[EnvValidation] Staging startup blocked: Firebase config must not target production project.');
    }
  }
}
