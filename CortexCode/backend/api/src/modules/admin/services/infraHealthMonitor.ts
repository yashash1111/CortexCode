import prisma from '../../../config/prisma';
import { MAIN_SUPER_ADMIN_EMAIL } from './adminHierarchy';
import { NotificationService } from '../../notifications/services/notification.service';
import { emitRealtimeEvent } from '../../realtime/socket.service';
import { checkRedisHealthDetailed } from '../../../config/redis';
import { AIClient } from '../../ai/services/ai.client';
import { getRedisQueueMetrics } from '../../../jobs/workers/workerManager';
import { AIGateway } from '../../ai/services/aiGateway';

type HealthState = 'unknown' | 'healthy' | 'unhealthy';

const lastState: { redis: HealthState; aiWorker: HealthState } = {
  redis: 'unknown',
  aiWorker: 'unknown',
};

export interface NonBlockingInfraSnapshot {
  redis: 'healthy' | 'unhealthy' | 'unknown';
  aiService: 'healthy' | 'unreachable' | 'unknown';
  checkedAt: string | null;
}

let cachedSnapshot: NonBlockingInfraSnapshot = {
  redis: 'unknown',
  aiService: 'unknown',
  checkedAt: null,
};
let cachedSnapshotAtMs = 0;
let snapshotInFlight: Promise<NonBlockingInfraSnapshot> | null = null;
const SNAPSHOT_TTL_MS = 15_000;

export async function refreshInfraHealthSnapshot(): Promise<NonBlockingInfraSnapshot> {
  if (snapshotInFlight) return snapshotInFlight;
  snapshotInFlight = (async () => {
    const [redisDetail, aiDetail] = await Promise.all([
      checkRedisHealthDetailed(),
      AIClient.healthDetailed(),
    ]);
    reportInfraHealthState({
      redisHealthy: redisDetail.healthy,
      redisError: redisDetail.error,
      aiWorkerHealthy: aiDetail.healthy,
      aiWorkerError: aiDetail.error,
    });
    cachedSnapshot = {
      redis: redisDetail.healthy ? 'healthy' : 'unhealthy',
      aiService: aiDetail.healthy ? 'healthy' : 'unreachable',
      checkedAt: new Date().toISOString(),
    };
    cachedSnapshotAtMs = Date.now();
    return cachedSnapshot;
  })().finally(() => {
    snapshotInFlight = null;
  });
  return snapshotInFlight;
}

export async function getNonBlockingInfraSnapshot(maxWaitMs = 250): Promise<NonBlockingInfraSnapshot> {
  const now = Date.now();
  if (cachedSnapshotAtMs > 0 && now - cachedSnapshotAtMs < SNAPSHOT_TTL_MS) {
    return cachedSnapshot;
  }
  const refreshPromise = refreshInfraHealthSnapshot();
  if (cachedSnapshotAtMs === 0 && maxWaitMs > 0) {
    // On first cold call, allow a short bounded wait (250ms) so fast local/same-region checks populate immediately,
    // without ever blocking Overview for 5.5s on unreachable/cold external services.
    return Promise.race([
      refreshPromise,
      new Promise<NonBlockingInfraSnapshot>((resolve) => setTimeout(() => resolve(cachedSnapshot), maxWaitMs)),
    ]);
  }
  // Stale-while-revalidate in background
  void refreshPromise.catch(() => {});
  return cachedSnapshot;
}

let cachedDiagnostics: { data: any; expiresAt: number } | null = null;
let diagnosticsInFlight: Promise<any> | null = null;
let lastDbSuccessAt: string | null = null;
let lastRedisSuccessAt: string | null = null;
let lastAiSuccessAt: string | null = null;

export async function getDiagnosticsSnapshot(options?: { fresh?: boolean }) {
  const now = Date.now();
  if (!options?.fresh && cachedDiagnostics && cachedDiagnostics.expiresAt > now) {
    return cachedDiagnostics.data;
  }
  if (diagnosticsInFlight) return diagnosticsInFlight;

  diagnosticsInFlight = (async () => {
    const checkedAt = new Date().toISOString();
    const [dbOk, redisDetail, queueMetrics, aiWorkerDetail] = await Promise.all([
      prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
      checkRedisHealthDetailed(),
      getRedisQueueMetrics(),
      AIClient.healthDetailed(),
    ]);

    if (dbOk) lastDbSuccessAt = checkedAt;
    if (redisDetail.healthy) lastRedisSuccessAt = checkedAt;
    if (aiWorkerDetail.healthy) lastAiSuccessAt = checkedAt;

    reportInfraHealthState({
      redisHealthy: redisDetail.healthy,
      redisError: redisDetail.error,
      aiWorkerHealthy: aiWorkerDetail.healthy,
      aiWorkerError: aiWorkerDetail.error,
    });

    const data = {
      serverTime: checkedAt,
      lastCheckedAt: checkedAt,
      uptimeSec: Math.round(process.uptime()),
      services: {
        api: 'healthy',
        database: dbOk ? 'healthy' : 'unavailable',
        redis: redisDetail.healthy ? 'healthy' : 'unavailable',
        aiService: aiWorkerDetail.healthy
          ? 'healthy'
          : aiWorkerDetail.reachable
            ? 'degraded'
            : 'unavailable',
      },
      lastSuccessAt: {
        database: lastDbSuccessAt,
        redis: lastRedisSuccessAt,
        aiService: lastAiSuccessAt,
      },
      redisDetails: {
        ...redisDetail,
        ...queueMetrics,
      },
      aiWorkerDetails: aiWorkerDetail,
      providersConfigured: AIGateway.getConfiguredProviders(),
    };

    cachedDiagnostics = { data, expiresAt: Date.now() + 10_000 };
    return data;
  })().finally(() => {
    diagnosticsInFlight = null;
  });

  return diagnosticsInFlight;
}

async function notifyMainAdminInfraEvent(params: {
  serviceKey: 'redis' | 'ai_worker';
  serviceName: string;
  healthy: boolean;
  detail?: string;
}) {
  try {
    const alertEmails = Array.from(
      new Set(['yashashyash1@gmail.com', MAIN_SUPER_ADMIN_EMAIL.toLowerCase()])
    );
    const admins = await prisma.user.findMany({
      where: { email: { in: alertEmails } },
      select: { id: true, email: true, name: true },
    });
    if (admins.length === 0) return;

    const statusWord = params.healthy ? 'Recovered (HEALTHY)' : 'Degraded (UNHEALTHY)';
    const title = `Infrastructure Alert: ${params.serviceName} ${statusWord}`;
    const message = params.healthy
      ? `${params.serviceName} is now healthy and responding normally.`
      : `${params.serviceName} failed health verification${params.detail ? `: ${params.detail}` : '.'}`;

    const eventId = `infra_${params.serviceKey}_${params.healthy ? 'up' : 'down'}_${Date.now()}`;

    await Promise.all(
      admins.map((admin) =>
        NotificationService.notify({
          eventId: `${eventId}_${admin.id}`,
          userId: admin.id,
          type: 'system',
          category: 'system',
          title,
          content: message,
          critical: !params.healthy,
          channels: { inApp: true, email: true, push: true },
        }).catch(() => {})
      )
    );

    emitRealtimeEvent({
      eventId: `${eventId}_rt`,
      type: 'notification',
      userId: admins[0].id,
      title,
      summary: message,
      data: { service: params.serviceKey, healthy: params.healthy },
    });
  } catch {
    // Non-blocking alerting
  }
}

export function reportInfraHealthState(params: {
  redisHealthy: boolean;
  redisError?: string;
  aiWorkerHealthy: boolean;
  aiWorkerError?: string;
}): void {
  const nextRedis: HealthState = params.redisHealthy ? 'healthy' : 'unhealthy';
  const nextAi: HealthState = params.aiWorkerHealthy ? 'healthy' : 'unhealthy';

  if (lastState.redis !== nextRedis && (lastState.redis !== 'unknown' || nextRedis === 'unhealthy')) {
    lastState.redis = nextRedis;
    void notifyMainAdminInfraEvent({
      serviceKey: 'redis',
      serviceName: 'Redis Queue',
      healthy: params.redisHealthy,
      detail: params.redisError,
    });
  } else {
    lastState.redis = nextRedis;
  }

  if (lastState.aiWorker !== nextAi && (lastState.aiWorker !== 'unknown' || nextAi === 'unhealthy')) {
    lastState.aiWorker = nextAi;
    void notifyMainAdminInfraEvent({
      serviceKey: 'ai_worker',
      serviceName: 'AI Gateway / Python Worker',
      healthy: params.aiWorkerHealthy,
      detail: params.aiWorkerError,
    });
  } else {
    lastState.aiWorker = nextAi;
  }
}
