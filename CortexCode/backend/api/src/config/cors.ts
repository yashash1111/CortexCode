const DEFAULT_PRODUCTION_ORIGINS = [
  'https://cortexcode-frontend.vercel.app',
  'https://cortexcode-web.onrender.com',
];

const DEV_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
];

function parseOriginList(raw?: string): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter((item) => Boolean(item) && !item.includes('*'));
}

export function getAllowedOrigins(): string[] {
  const isStaging =
    process.env.IS_STAGING === 'true' ||
    (process.env.APP_ENV || '').trim().toLowerCase() === 'staging' ||
    (process.env.ENVIRONMENT || '').trim().toLowerCase() === 'staging';

  const configured = [
    ...parseOriginList(process.env.CLIENT_URL),
    ...parseOriginList(process.env.FRONTEND_URL),
    ...parseOriginList(process.env.ALLOWED_ORIGINS),
    ...parseOriginList(process.env.CORS_ORIGINS),
    ...(isStaging ? [] : DEFAULT_PRODUCTION_ORIGINS),
  ];

  if (process.env.NODE_ENV !== 'production') {
    configured.push(...DEV_ORIGINS);
  }

  return Array.from(new Set(configured));
}

export function isOriginAllowed(origin?: string): boolean {
  if (!origin) return true;
  const normalized = origin.trim().replace(/\/+$/, '');
  return getAllowedOrigins().includes(normalized);
}
