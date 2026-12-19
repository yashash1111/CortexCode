const PRODUCTION_APP_URL = 'https://cortexcode-frontend.vercel.app';

const DISALLOWED_PROD_HOSTS = ['localhost', '127.0.0.1', 'cortexcode-web.onrender.com'];

/**
 * Returns the canonical public frontend base URL (no trailing slash).
 * In production, rejects localhost/loopback/legacy Render URLs so email links
 * and OAuth redirects always point to the deployed Vercel frontend.
 */
export function getPublicAppUrl(): string {
  const candidates = [
    process.env.FRONTEND_URL,
    process.env.CLIENT_URL,
    process.env.NEXT_PUBLIC_APP_URL,
  ];

  for (const raw of candidates) {
    const trimmed = (raw || '').trim().replace(/\/+$/, '');
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (process.env.NODE_ENV === 'production') {
        if (DISALLOWED_PROD_HOSTS.includes(parsed.hostname.toLowerCase())) {
          continue;
        }
      }
      return trimmed;
    } catch {
      // Ignore malformed URL env values
    }
  }

  return process.env.NODE_ENV === 'production' ? PRODUCTION_APP_URL : 'http://localhost:3000';
}
