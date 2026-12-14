import Redis from 'ioredis';

const EXPLICIT_REDIS_URL = process.env.REDIS_URL?.trim();
const REDIS_URL = EXPLICIT_REDIS_URL || 'redis://localhost:6379';

export const connection = new Redis(REDIS_URL, {
  maxRetriesPerRequest: null,
  enableReadyCheck: true,
  lazyConnect: !EXPLICIT_REDIS_URL,
  retryStrategy(times) {
    if (!EXPLICIT_REDIS_URL && times > 2) {
      return null;
    }
    if (times > 10) {
      return 10000;
    }
    return Math.min(times * 250, 3000);
  },
});

let lastErrorLog = 0;
connection.on('error', (err) => {
  const now = Date.now();
  if (now - lastErrorLog > 60000) {
    console.warn('[Redis] Connection unavailable:', err.message || 'ECONNREFUSED');
    lastErrorLog = now;
  }
});

export async function checkRedisHealth(): Promise<boolean> {
  if (!EXPLICIT_REDIS_URL && connection.status !== 'ready') {
    return false;
  }
  try {
    if (connection.status === 'end') return false;
    const pingPromise = (async () => {
      if (connection.status === 'wait') {
        await connection.connect();
      }
      const res = await connection.ping();
      return res === 'PONG';
    })();
    return await Promise.race([
      pingPromise,
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 600)),
    ]);
  } catch {
    return false;
  }
}
