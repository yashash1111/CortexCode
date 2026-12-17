import prisma from '../../../config/prisma';
import { MAIN_SUPER_ADMIN_EMAIL } from './adminHierarchy';
import { NotificationService } from '../../notifications/services/notification.service';
import { emitRealtimeEvent } from '../../realtime/socket.service';

type HealthState = 'unknown' | 'healthy' | 'unhealthy';

const lastState: { redis: HealthState; aiWorker: HealthState } = {
  redis: 'unknown',
  aiWorker: 'unknown',
};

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
