import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import adminControlRoutes from '../routes/adminControl.routes';
import adminAiRoutes from '../routes/adminAi.routes';
import supportRoutes from '../../support/support.routes';
import assessmentRoutes from '../../assessments/routes/assessment.routes';
import prisma from '../../../config/prisma';
import { generateAccessToken } from '../../../shared/utils/jwt';

function startTestServer(): Promise<{ server: http.Server; baseUrl: string }> {
  const testApp = express();
  testApp.use(express.json());
  testApp.use('/api/admin/control', adminControlRoutes);
  testApp.use('/api/admin/ai-providers', adminAiRoutes);
  testApp.use('/api/support', supportRoutes);
  testApp.use('/api/assessments', assessmentRoutes);
  return new Promise((resolve) => {
    const server = testApp.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test('Route-level RBAC matrix: 401 unauth, 403 ordinary user, 423 locked admin, granular secondary admin, full Main Super Admin', async () => {
  const { server, baseUrl } = await startTestServer();
  const origUserFind = prisma.user.findUnique;
  const origRefreshFind = prisma.refreshToken.findFirst;
  const origProviderFind = (prisma as any).aIProviderConfig?.findMany;
  const origUsageAgg = prisma.usageLog.aggregate;
  const origUsageGroup = prisma.usageLog.groupBy;
  const origHealthEvents = prisma.aIProviderHealthEvent.findMany;
  const origTicketsFind = prisma.supportTicket.findMany;
  const origTicketsCount = prisma.supportTicket.count;
  const origUsersFindMany = prisma.user.findMany;

  const users: Record<string, any> = {
    'u-ordinary': {
      id: 'u-ordinary',
      email: 'user@example.com',
      name: 'Ordinary User',
      role: 'USER',
      emailVerified: true,
      accountStatus: 'active',
      adminRole: null,
    },
    'u-sec-locked': {
      id: 'u-sec-locked',
      email: 'locked@example.com',
      name: 'Locked Admin',
      role: 'ADMIN',
      emailVerified: true,
      accountStatus: 'active',
      adminRole: {
        level: 'SECONDARY_ADMIN',
        status: 'active',
        sessionLockedAt: new Date(),
        permissions: [{ permission: 'monitoring.read' }, { permission: 'users.read' }],
      },
    },
    'u-sec-monitoring': {
      id: 'u-sec-monitoring',
      email: 'mon@example.com',
      name: 'Monitoring Admin',
      role: 'ADMIN',
      emailVerified: true,
      accountStatus: 'active',
      adminRole: {
        level: 'SECONDARY_ADMIN',
        status: 'active',
        sessionLockedAt: null,
        permissions: [{ permission: 'monitoring.read' }],
      },
    },
    'u-main-super': {
      id: 'u-main-super',
      email: 'yashashyashash1@gmail.com',
      name: 'Main Super Admin',
      role: 'SUPER_ADMIN',
      emailVerified: true,
      accountStatus: 'active',
      adminRole: {
        level: 'MAIN_SUPER_ADMIN',
        status: 'active',
        sessionLockedAt: null,
        permissions: [],
      },
    },
  };

  try {
    (prisma.user as any).findUnique = async ({ where }: any) => {
      const u = users[where?.id];
      return u ? { ...u, refreshTokens: [{ id: 'valid-sid' }] } : null;
    };
    (prisma.refreshToken as any).findFirst = async ({ where }: any) =>
      where?.id === 'valid-sid' ? { id: 'valid-sid', userId: where.userId, revokedAt: null } : null;
    if ((prisma as any).aIProviderConfig) {
      (prisma as any).aIProviderConfig.findMany = async () => [];
    }
    (prisma.usageLog as any).aggregate = async () => ({ _sum: { totalTokens: 0, estimatedCost: 0 }, _count: { _all: 0 } });
    (prisma.usageLog as any).groupBy = async () => [];
    (prisma.aIProviderHealthEvent as any).findMany = async () => [];
    (prisma.supportTicket as any).findMany = async () => [];
    (prisma.supportTicket as any).count = async () => 0;
    (prisma.user as any).findMany = async () => [];

    const tokUser = generateAccessToken('u-ordinary', 'valid-sid');
    const tokLocked = generateAccessToken('u-sec-locked', 'valid-sid');
    const tokMon = generateAccessToken('u-sec-monitoring', 'valid-sid');
    const tokMain = generateAccessToken('u-main-super', 'valid-sid');

    // 1. Unauthenticated -> 401
    for (const p of ['/api/admin/control/overview', '/api/admin/ai-providers', '/api/support/admin/tickets', '/api/assessments']) {
      const r = await fetch(`${baseUrl}${p}`);
      assert.equal(r.status, 401, `Expected 401 for unauthenticated ${p}`);
    }

    // 2. Ordinary user -> 403 on all admin routes
    for (const p of ['/api/admin/control/overview', '/api/admin/ai-providers', '/api/support/admin/tickets']) {
      const r = await fetch(`${baseUrl}${p}`, { headers: { Authorization: `Bearer ${tokUser}` } });
      assert.equal(r.status, 403, `Expected 403 for ordinary user on ${p}`);
    }

    // 3. Locked secondary admin -> 423
    const lockedRes = await fetch(`${baseUrl}/api/admin/ai-providers`, {
      headers: { Authorization: `Bearer ${tokLocked}` },
    });
    assert.equal(lockedRes.status, 423);

    // 4. Secondary admin with ONLY monitoring.read:
    //    - 200 on GET /api/admin/ai-providers
    //    - 403 on PATCH /api/admin/ai-providers/gemini (requires settings.manage)
    //    - 403 on GET /api/support/admin/tickets (requires users.read)
    //    - 403 on GET /api/admin/control/admins (requires Main Super Admin)
    const monAiGet = await fetch(`${baseUrl}/api/admin/ai-providers`, {
      headers: { Authorization: `Bearer ${tokMon}` },
    });
    assert.equal(monAiGet.status, 200);

    const monAiPatch = await fetch(`${baseUrl}/api/admin/ai-providers/gemini`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokMon}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(monAiPatch.status, 403);

    const monSupGet = await fetch(`${baseUrl}/api/support/admin/tickets`, {
      headers: { Authorization: `Bearer ${tokMon}` },
    });
    assert.equal(monSupGet.status, 403);

    const monAdmins = await fetch(`${baseUrl}/api/admin/control/admins`, {
      headers: { Authorization: `Bearer ${tokMon}` },
    });
    assert.equal(monAdmins.status, 403);

    // 5. Main Super Admin -> 200 on all admin endpoints
    const mainAdmins = await fetch(`${baseUrl}/api/admin/control/admins`, {
      headers: { Authorization: `Bearer ${tokMain}` },
    });
    assert.equal(mainAdmins.status, 200);

    const mainSup = await fetch(`${baseUrl}/api/support/admin/tickets`, {
      headers: { Authorization: `Bearer ${tokMain}` },
    });
    assert.equal(mainSup.status, 200);
  } finally {
    (prisma.user as any).findUnique = origUserFind;
    (prisma.refreshToken as any).findFirst = origRefreshFind;
    if ((prisma as any).aIProviderConfig && origProviderFind) (prisma as any).aIProviderConfig.findMany = origProviderFind;
    (prisma.usageLog as any).aggregate = origUsageAgg;
    (prisma.usageLog as any).groupBy = origUsageGroup;
    (prisma.aIProviderHealthEvent as any).findMany = origHealthEvents;
    (prisma.supportTicket as any).findMany = origTicketsFind;
    (prisma.supportTicket as any).count = origTicketsCount;
    (prisma.user as any).findMany = origUsersFindMany;
    server.closeAllConnections?.();
    server.close();
  }
});

test.after(() => {
  setTimeout(() => process.exit(process.exitCode || 0), 100).unref();
});
