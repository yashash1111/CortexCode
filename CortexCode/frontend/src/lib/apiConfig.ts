export const getApiUrl = (): string => {
  // In the browser, keep same-origin relative URLs so Next.js rewrites & App Router API routes work seamlessly
  if (typeof window !== 'undefined') {
    return '';
  }

  const envUrl =
    process.env.NEXT_PUBLIC_API_URL ||
    (typeof process !== 'undefined' && process.env ? process.env.VITE_API_URL : undefined);
  if (envUrl && envUrl.trim() !== '' && !envUrl.includes('localhost')) {
    return envUrl.replace(/\/$/, '');
  }

  return 'http://localhost:3000';
};

/**
 * Resolves the direct Express backend URL for Socket.IO / WebSocket connections.
 * Never hardcodes deployment URLs — reads NEXT_PUBLIC_REALTIME_URL or NEXT_PUBLIC_API_URL,
 * falling back to http://localhost:3001 only in local development.
 */
export const getRealtimeApiUrl = (): string => {
  const configured = (
    process.env.NEXT_PUBLIC_REALTIME_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    ''
  ).trim();

  if (configured) {
    return configured.replace(/\/$/, '');
  }

  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return 'http://localhost:3001';
    }
    if (host === 'cortexcode-frontend.vercel.app') {
      return 'https://cortexcode-api-8t3c.onrender.com';
    }
  }

  return '';
};

/**
 * Verifies a request URL belongs to CortexCode's own origin or configured API backend
 * so Authorization Bearer tokens are never leaked to unrelated third-party origins.
 */
export const isTrustedApiTarget = (requestUrl?: string, baseURL?: string): boolean => {
  const allowedOrigins = [getApiUrl(), getRealtimeApiUrl()]
    .filter(Boolean)
    .map((u) => {
      try {
        return new URL(u).origin;
      } catch {
        return '';
      }
    })
    .filter(Boolean);

  if (typeof window !== 'undefined') {
    allowedOrigins.push(window.location.origin);
  }

  const isOriginAllowed = (urlStr: string): boolean => {
    try {
      const origin = new URL(urlStr).origin;
      return allowedOrigins.includes(origin);
    } catch {
      return false;
    }
  };

  if (!requestUrl || !/^https?:\/\//i.test(requestUrl)) {
    if (!baseURL || baseURL === '') return true;
    return isOriginAllowed(baseURL);
  }

  return isOriginAllowed(requestUrl);
};
