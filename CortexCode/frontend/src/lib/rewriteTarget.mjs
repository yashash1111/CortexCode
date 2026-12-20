const PRODUCTION_API_HOST = 'cortexcode-api-8t3c.onrender.com';

/**
 * Resolves the backend rewrite destination URL for Next.js.
 * Fails closed on Vercel Preview/Staging if explicit staging API URLs are missing
 * or point to the production API host.
 */
export function resolveBackendRewriteUrl(env = process.env) {
  const isVercel = env.VERCEL === '1';
  const vercelEnv = (env.VERCEL_ENV || '').trim().toLowerCase();
  const explicitRaw = (env.INTERNAL_API_URL || env.NEXT_PUBLIC_API_URL || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/\/+$/, '');

  if (isVercel && vercelEnv === 'preview') {
    if (!explicitRaw) {
      throw new Error(
        '[NextConfig] Vercel Preview/Staging build blocked: set explicit INTERNAL_API_URL or NEXT_PUBLIC_API_URL (cannot fall back to production API).'
      );
    }
    const candidate = /^https?:\/\//i.test(explicitRaw) ? explicitRaw : `https://${explicitRaw}`;
    const parsed = new URL(candidate);
    if (parsed.hostname === PRODUCTION_API_HOST) {
      throw new Error(
        '[NextConfig] Vercel Preview/Staging build blocked: preview deployment must not target the production API origin.'
      );
    }
    return candidate;
  }

  const defaultBackendUrl =
    isVercel && vercelEnv === 'production'
      ? `https://${PRODUCTION_API_HOST}`
      : 'http://localhost:3001';

  const rawBackendUrl = explicitRaw || defaultBackendUrl;
  const normalized =
    rawBackendUrl.startsWith('http://') || rawBackendUrl.startsWith('https://')
      ? rawBackendUrl
      : `https://${rawBackendUrl}`;

  // Validate URL syntax
  new URL(normalized);
  return normalized;
}
