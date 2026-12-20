import 'dotenv/config';
import http from 'http';
import app, { markServerDraining } from './app';
import { closeRedisConnection } from './config/redis';
import prisma from './config/prisma';
import { validateAIConfigAtStartup } from './modules/ai/services/aiConfig';
import { validateBackendEnvAtStartup } from './config/env';
import { getOtpHmacSecretStatus } from './modules/auth/services/authChallenge.service';
import { closeSocketServer, initSocketServer } from './modules/realtime/socket.service';
import {
  attachRedisWorkerLifecycle,
  initBackgroundWorkers,
  shutdownBackgroundWorkers,
} from './jobs/workers/workerManager';
import { EmailOutboxService } from './modules/notifications/services/emailOutbox.service';
import { refreshInfraHealthSnapshot } from './modules/admin/services/infraHealthMonitor';

const PORT = process.env.PORT || 3001;

validateBackendEnvAtStartup();
validateAIConfigAtStartup();
const otpSecretStatus = getOtpHmacSecretStatus();
if (process.env.NODE_ENV === 'production' && (!otpSecretStatus.configured || !otpSecretStatus.strong)) {
  console.warn('[Security] OTP_HMAC_SECRET is missing or shorter than 32 characters; OTP verification will fail closed until configured.');
}

const httpServer = http.createServer(app);
initSocketServer(httpServer);
attachRedisWorkerLifecycle();

async function ensureCriticalSchemaColumns() {
  try {
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "Message"
        ADD COLUMN IF NOT EXISTS "feedbackContentType" TEXT,
        ADD COLUMN IF NOT EXISTS "feedbackUpdatedAt" TIMESTAMP(3);
    `);
    await prisma.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "Message_feedback_feedbackUpdatedAt_idx"
        ON "Message"("feedback", "feedbackUpdatedAt");
    `);
    await prisma.$executeRawUnsafe(`
      ALTER TABLE "UserMemory"
        ADD COLUMN IF NOT EXISTS "projectKey" TEXT,
        ADD COLUMN IF NOT EXISTS "sourceConversationId" TEXT,
        ADD COLUMN IF NOT EXISTS "confidence" TEXT NOT NULL DEFAULT 'confirmed',
        ADD COLUMN IF NOT EXISTS "verified" BOOLEAN NOT NULL DEFAULT true;
    `);
    await prisma.$executeRawUnsafe(`
      CREATE INDEX IF NOT EXISTS "UserMemory_userId_projectKey_idx"
        ON "UserMemory"("userId", "projectKey");
    `);
  } catch (err: any) {
    console.warn('[SchemaGuard] Non-fatal startup schema check failed:', err?.message || err);
  }
}

httpServer.listen(Number(PORT), '0.0.0.0', async () => {
  console.log(`Server is running on port ${PORT} (HTTP + Socket.IO)`);
  void prisma.$queryRaw`SELECT 1`.catch(() => {});
  void ensureCriticalSchemaColumns();
  EmailOutboxService.startWorker();
  void refreshInfraHealthSnapshot().catch(() => {});
  const started = await initBackgroundWorkers();
  if (!started) {
    console.warn('[Workers] Redis unavailable at boot — workers will auto-initialize when Redis connects.');
  }
});

async function gracefulShutdown(signal: string) {
  markServerDraining();
  console.log(`[Server] Received ${signal}. Draining readiness, closing workers, Socket.IO, Redis, Prisma, and HTTP server...`);
  EmailOutboxService.stopWorker();
  await shutdownBackgroundWorkers().catch(() => {});
  await closeSocketServer().catch(() => {});
  await closeRedisConnection().catch(() => {});
  await prisma.$disconnect().catch(() => {});
  httpServer.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
