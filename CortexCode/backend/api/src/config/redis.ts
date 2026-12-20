import Redis from 'ioredis';

function normalizeRedisUrl(raw?: string): string | undefined {
  const trimmed = (raw || '').trim();
  if (!trimmed) return undefined;
  const hasTlsFlag = /--tls\b/i.test(trimmed);
  const match = trimmed.match(/rediss?:\/\/\S+/i);
  let extracted = match ? match[0] : trimmed;
  if ((hasTlsFlag || /upstash\.io/i.test(extracted)) && extracted.startsWith('redis://')) {
    extracted = 'rediss://' + extracted.slice('redis://'.length);
  }
  return extracted;
}

const EXPLICIT_REDIS_URL = normalizeRedisUrl(process.env.REDIS_URL);
const REDIS_URL = EXPLICIT_REDIS_URL || 'redis://localhost:6379';
const IS_TLS = REDIS_URL.startsWith('rediss://');

/**
 * Returns an environment-namespaced BullMQ Redis key prefix so staging,
 * development, test, and production queues/jobs can never collide.
 */
export function getQueuePrefix(): string {
  const isStaging =
    process.env.IS_STAGING === 'true' ||
    (process.env.APP_ENV || '').trim().toLowerCase() === 'staging' ||
    (process.env.ENVIRONMENT || '').trim().toLowerCase() === 'staging';
  if (isStaging) return 'cortexcode:staging';
  const nodeEnv = (process.env.NODE_ENV || 'development').trim().toLowerCase();
  const safeEnv = nodeEnv.replace(/[^a-z0-9_-]/g, '') || 'development';
  return `cortexcode:${safeEnv}`;
}

export const connection = new Redis(REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  connectTimeout: 5000,
  lazyConnect: !EXPLICIT_REDIS_URL,
  ...(IS_TLS ? { tls: { rejectUnauthorized: true } } : {}),
  retryStrategy(times) {
    if (!EXPLICIT_REDIS_URL && times > 2) {
      return null;
    }
    return Math.min(times * 500, 5_000);
  },
});

let lastErrorLog = 0;
let lastRedisError: string | null = null;
connection.on('error', (err) => {
  lastRedisError = err?.message || 'Redis connection error';
  const now = Date.now();
  if (now - lastErrorLog > 60_000) {
    console.warn('[Redis] Connection unavailable:', lastRedisError);
    lastErrorLog = now;
  }
});

connection.on('ready', () => {
  lastRedisError = null;
  console.log('[Redis] Authenticated connection ready.');
});

export interface RedisHealthDetail {
  healthy: boolean;
  latencyMs: number | null;
  status: string;
  error?: string;
}

export async function checkRedisHealthDetailed(): Promise<RedisHealthDetail> {
  if (!EXPLICIT_REDIS_URL && connection.status !== 'ready') {
    return {
      healthy: false,
      latencyMs: null,
      status: connection.status,
      error: 'REDIS_URL is not configured',
    };
  }
  const startedAt = Date.now();
  try {
    if (connection.status === 'end') {
      return { healthy: false, latencyMs: null, status: 'end', error: 'Redis connection closed' };
    }
    const pingPromise = (async () => {
      if (connection.status === 'wait') {
        await connection.connect();
      }
      const res = await connection.ping();
      return res === 'PONG';
    })();

    const ok = await Promise.race([
      pingPromise,
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5500)),
    ]);

    return {
      healthy: ok,
      latencyMs: ok ? Date.now() - startedAt : null,
      status: connection.status,
      ...(ok
        ? {}
        : {
            error: lastRedisError
              ? `${lastRedisError} (status: ${connection.status})`
              : `Redis PING timed out (status: ${connection.status})`,
          }),
    };
  } catch (err: any) {
    return {
      healthy: false,
      latencyMs: null,
      status: connection.status,
      error: err?.message || 'Redis connection error',
    };
  }
}

export async function checkRedisHealth(): Promise<boolean> {
  const detail = await checkRedisHealthDetailed();
  return detail.healthy;
}

export async function closeRedisConnection(): Promise<void> {
  try {
    if (connection.status !== 'end') {
      await connection.quit();
    }
  } catch {
    connection.disconnect();
  }
}
