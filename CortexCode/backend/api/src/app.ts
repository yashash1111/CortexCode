import express, { Application, Request, Response, NextFunction } from 'express';
import dns from 'dns';
import net from 'net';

// Force IPv4-first DNS resolution and disable Happy Eyeballs IPv6 race for PaaS containers without IPv6 egress
dns.setDefaultResultOrder('ipv4first');
if (typeof net.setDefaultAutoSelectFamily === 'function') {
  net.setDefaultAutoSelectFamily(false);
}
import crypto from 'crypto';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import prisma from './config/prisma';
import { checkRedisHealth } from './config/redis';
import { isOriginAllowed } from './config/cors';
import { AIClient } from './modules/ai/services/ai.client';
import { AIGateway } from './modules/ai/services/aiGateway';
import { getEmailProviderConfig } from './modules/notifications/services/emailDispatcher.service';
import { apiRateLimiter } from './middleware/rateLimit.middleware';

import authRoutes from './modules/auth/routes/auth.routes';
import githubRoutes from './modules/github/routes/github.routes';
import repositoryRoutes from './modules/repositories/routes/repository.routes';
import aiRoutes from './modules/ai/routes/ai.routes';
import webhookRoutes from './modules/github/routes/webhook.routes';
import conversationRoutes from './modules/chat/routes/conversation.routes';
import uploadRoutes from './modules/docs/routes/upload.routes';
import workspaceRoutes from './modules/workspaces/routes/workspace.routes';
import demoRoutes from './modules/chat/routes/demo.routes';
import assessmentRoutes from './modules/assessments/routes/assessment.routes';
import chatRoutes from './modules/chat/routes/chat.routes';
import jobsRoutes from './modules/observability/routes/jobs.routes';
import docsRoutes from './modules/docs/routes/docs.routes';
import githubIntelRoutes from './modules/github/routes/githubIntel.routes';
import adminAiRoutes from './modules/admin/routes/adminAi.routes';
import adminControlRoutes from './modules/admin/routes/adminControl.routes';
import mockInterviewRoutes from './modules/mock-interviews/routes/mockInterview.routes';
import profileRoutes from './modules/profile/routes/profile.routes';
import imageRoutes from './modules/ai/routes/image.routes';
import resumeRoutes from './modules/resume-analyzer/routes/resume.routes';
import billingRoutes from './modules/billing/billing.routes';
import memoryRoutes from './modules/ai/routes/memory.routes';
import { BillingController } from './modules/billing/billing.controller';
import notificationRoutes from './modules/notifications/routes/notification.routes';
import { NotificationController } from './modules/notifications/controllers/notification.controller';
import supportRoutes from './modules/support/support.routes';
import interviewerRoutes from './modules/interviewer/interviewer.routes';

const app: Application = express();
app.set('trust proxy', 1);

let isDraining = false;
export function markServerDraining() {
  isDraining = true;
}

// Security Middleware (allow cross-origin <img>/<object> embedding for Vercel -> Render API assets)
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);
app.use(cookieParser() as any);

// Structured Request-ID & Safe Failure Telemetry Middleware
app.use((req: Request, res: Response, next: NextFunction) => {
  const incomingId = req.headers['x-request-id'];
  const requestId =
    typeof incomingId === 'string' && incomingId.trim().length > 0 && incomingId.trim().length <= 64
      ? incomingId.trim()
      : `req_${crypto.randomBytes(6).toString('hex')}`;
  (req as any).requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = Date.now();
  const origWriteHead = res.writeHead.bind(res) as (...a: any[]) => Response;
  (res as any).writeHead = (...args: any[]) => {
    if (!res.headersSent) {
      const totalMs = Date.now() - startedAt;
      const authMs = typeof req.authDurationMs === 'number' ? req.authDurationMs : 0;
      res.setHeader('Server-Timing', `auth;dur=${authMs}, total;dur=${totalMs}`);
    }
    return origWriteHead(...args);
  };

  res.on('finish', () => {
    if (res.statusCode >= 400) {
      console.warn(
        JSON.stringify({
          level: res.statusCode >= 500 ? 'error' : 'warn',
          event: 'http_error',
          requestId,
          method: req.method,
          path: req.originalUrl.split('?')[0],
          statusCode: res.statusCode,
          durationMs: Date.now() - startedAt,
        })
      );
    }
  });
  next();
});
// Razorpay & Resend webhooks MUST receive raw body for HMAC-SHA256 signature verification
app.post('/api/billing/webhook', express.raw({ type: 'application/json' }), BillingController.handleWebhook);
app.post('/api/notifications/webhooks/resend', express.raw({ type: 'application/json' }), NotificationController.handleResendWebhook);
app.use(
  express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

// Strict CORS configuration (no wildcard origins with credentials)
app.use(
  cors({
    origin: (origin, callback) => {
      if (isOriginAllowed(origin)) {
        callback(null, true);
      } else {
        callback(new Error(`CORS policy blocked origin: ${origin}`));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  })
);

// Global API rate limiting
app.use('/api', apiRateLimiter);

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/github', githubRoutes);
app.use('/api/repositories', repositoryRoutes);
app.use('/api/repositories/:id/ai', aiRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/webhooks', webhookRoutes);
app.use('/api/conversations', conversationRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/workspaces', workspaceRoutes);
app.use('/api/demo', demoRoutes);
app.use('/api/assessments', assessmentRoutes);
app.use('/api/jobs', jobsRoutes);
app.use('/api/docs', docsRoutes);
app.use('/api/github-intel', githubIntelRoutes);
app.use('/api/admin/ai-providers', adminAiRoutes);
app.use('/api/admin/control', adminControlRoutes);
app.use('/api/mock-interviews', mockInterviewRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/images', imageRoutes);
app.use('/api/resume-analyzer', resumeRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/memories', memoryRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/interviewer', interviewerRoutes);

// Liveness Health Check (process alive, no external dependency checks)
app.get('/health/live', (_req: Request, res: Response) => {
  res.status(200).json({ status: 'alive', service: 'api', uptimeSeconds: Math.floor(process.uptime()) });
});

// Readiness & Deep Health Check
app.get('/health/ready', async (_req: Request, res: Response) => {
  if (isDraining) {
    return res.status(503).json({
      status: 'draining',
      services: { api: 'draining', database: 'unknown', redis: 'unknown', aiService: 'unknown' },
    });
  }
  const [dbOk, redisOk, aiServiceOk] = await Promise.all([
    prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
    checkRedisHealth(),
    AIClient.health(),
  ]);

  const allHealthy = dbOk && redisOk;

  res.status(allHealthy ? 200 : 503).json({
    status: allHealthy ? 'ready' : 'not_ready',
    providers: AIGateway.getConfiguredProviders(),
    services: {
      api: 'healthy',
      database: dbOk ? 'healthy' : 'unhealthy',
      redis: redisOk ? 'healthy' : 'unhealthy',
      aiService: aiServiceOk ? 'healthy' : 'unreachable',
    },
  });
});

// Backward-compatible Health Check (readiness)
app.get('/health', async (req: Request, res: Response) => {
  const [dbOk, redisOk, aiServiceOk] = await Promise.all([
    prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
    checkRedisHealth(),
    AIClient.health(),
  ]);

  const allHealthy = dbOk && redisOk;
  const emailCfg = getEmailProviderConfig();

  res.status(allHealthy ? 200 : 503).json({
    status: allHealthy ? 'ok' : 'degraded',
    commit: process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || null,
    providers: AIGateway.getConfiguredProviders(),
    email: {
      configured:
        emailCfg.brevoApiConfigured ||
        emailCfg.resendApiConfigured ||
        emailCfg.gmailSmtpConfigured ||
        emailCfg.customSmtpConfigured,
      brevoApiConfigured: emailCfg.brevoApiConfigured,
      resendApiConfigured: emailCfg.resendApiConfigured,
      resendSandboxSender: emailCfg.from.toLowerCase().includes('onboarding@resend.dev'),
      gmailSmtpConfigured: emailCfg.gmailSmtpConfigured,
      customSmtpConfigured: emailCfg.customSmtpConfigured,
      preferredTransport: emailCfg.preferredTransport,
    },
    services: {
      api: 'healthy',
      database: dbOk ? 'healthy' : 'unhealthy',
      redis: redisOk ? 'healthy' : 'unhealthy',
      aiService: aiServiceOk ? 'healthy' : 'unreachable',
    },
  });
});

// Safe Global Error Handler
app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  const requestId = (req as any).requestId || `req_${crypto.randomBytes(6).toString('hex')}`;
  const status = err.status || (err.message?.startsWith('CORS') ? 403 : 500);
  const code =
    typeof err.code === 'string'
      ? err.code
      : status === 400
        ? 'BAD_REQUEST'
        : status === 401
          ? 'UNAUTHORIZED'
          : status === 403
            ? 'FORBIDDEN'
            : status === 404
              ? 'NOT_FOUND'
              : status === 429
                ? 'RATE_LIMITED'
                : 'INTERNAL_ERROR';
  const message =
    process.env.NODE_ENV === 'production' && status === 500
      ? 'Internal server error'
      : err.message || 'Internal server error';
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'unhandled_api_error',
      requestId,
      method: req.method,
      path: req.originalUrl.split('?')[0],
      statusCode: status,
      code,
    })
  );
  res.status(status).json({ success: false, error: { code, message, requestId } });
});

export default app;
