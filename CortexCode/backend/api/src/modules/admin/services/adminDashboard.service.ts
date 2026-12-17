import prisma from '../../../config/prisma';
import { checkRedisHealth } from '../../../config/redis';
import { AIClient } from '../../ai/services/ai.client';
import { AIGateway } from '../../ai/services/aiGateway';
import { revokeUserSessions } from '../../users/services/securityService';
import { assertNotTargetingMainSuperAdmin, type AdminAuthContext } from './adminHierarchy';
import { recordAdminAuditLog } from './adminManagement.service';

export type OverviewDateRange = 'all' | 'today' | 'yesterday' | '7d' | '30d' | 'custom';

function resolveDateBounds(range: OverviewDateRange = 'all', from?: string, to?: string): { gte?: Date; lte?: Date } {
  const now = new Date();
  if (range === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { gte: start, lte: now };
  }
  if (range === 'yesterday') {
    const start = new Date(now);
    start.setDate(start.getDate() - 1);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setHours(23, 59, 59, 999);
    return { gte: start, lte: end };
  }
  if (range === '7d') {
    return { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000), lte: now };
  }
  if (range === '30d') {
    return { gte: new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000), lte: now };
  }
  if (range === 'custom') {
    const bounds: { gte?: Date; lte?: Date } = {};
    if (from) {
      const d = new Date(from);
      if (!Number.isNaN(d.getTime())) bounds.gte = d;
    }
    if (to) {
      const d = new Date(to);
      if (!Number.isNaN(d.getTime())) {
        d.setHours(23, 59, 59, 999);
        bounds.lte = d;
      }
    }
    return bounds;
  }
  return {};
}

export class AdminDashboardService {
  static async getOverviewMetrics(params?: { range?: OverviewDateRange; from?: string; to?: string }) {
    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const startOfWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const onlineCutoff = new Date(now.getTime() - 2 * 60 * 1000); // 2-minute heartbeat window
    const range = params?.range || 'all';
    const bounds = resolveDateBounds(range, params?.from, params?.to);
    const createdAtFilter = bounds.gte || bounds.lte ? { createdAt: bounds } : {};
    const startedAtFilter = bounds.gte || bounds.lte ? { startedAt: bounds } : {};
    const capturedAtFilter = bounds.gte || bounds.lte ? { createdAt: bounds } : {};

    const [
      totalUsers,
      activeUsers,
      suspendedUsers,
      onlineUsers,
      regToday,
      regWeek,
      regMonth,
      proUsers,
      proMonthlyUsers,
      proYearlyUsers,
      activeSubs,
      expiredSubs,
      cancelledSubs,
      capturedPayments,
      failedPaymentsCount,
      refundedPaymentsCount,
      totalPaymentsCount,
      aiUsageAgg,
      docsCount,
      reposCount,
      assessmentsCount,
      mockInterviewsCount,
      resumeAnalysesCount,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { accountStatus: 'active' } }),
      prisma.user.count({ where: { accountStatus: 'suspended' } }),
      prisma.userPresence.count({ where: { status: 'online', lastHeartbeatAt: { gte: onlineCutoff } } }),
      prisma.user.count({ where: { createdAt: { gte: startOfToday } } }),
      prisma.user.count({ where: { createdAt: { gte: startOfWeek } } }),
      prisma.user.count({ where: { createdAt: { gte: startOfMonth } } }),
      prisma.userEntitlement.count({ where: { isPro: true } }),
      prisma.userEntitlement.count({ where: { isPro: true, planCode: 'pro_monthly' } }),
      prisma.userEntitlement.count({ where: { isPro: true, planCode: 'pro_yearly' } }),
      prisma.subscription.count({ where: { status: 'active' } }),
      prisma.subscription.count({ where: { status: 'expired' } }),
      prisma.subscription.count({ where: { status: 'cancelled' } }),
      prisma.payment.findMany({
        where: { status: 'captured', ...capturedAtFilter },
        select: { amount: true, metadata: true },
      }),
      prisma.payment.count({ where: { status: 'failed', ...createdAtFilter } }),
      prisma.payment.count({ where: { status: 'refunded', ...createdAtFilter } }),
      prisma.payment.count({ where: createdAtFilter }),
      prisma.usageLog.aggregate({
        where: createdAtFilter,
        _sum: { totalTokens: true, estimatedCost: true },
        _avg: { latencyMs: true },
        _count: { id: true },
      }),
      prisma.document.count({ where: createdAtFilter }),
      prisma.repository.count({ where: createdAtFilter }),
      prisma.assessmentSession.count({ where: startedAtFilter }),
      prisma.mockInterviewSession.count({ where: createdAtFilter }),
      prisma.resumeAnalysis.count({ where: createdAtFilter }),
    ]);

    let totalRevenueInrPaise = 0;
    let liveRevenueInrPaise = 0;
    let testRevenueInrPaise = 0;
    for (const p of capturedPayments) {
      totalRevenueInrPaise += p.amount;
      const mode = (p.metadata as Record<string, unknown> | null)?.mode;
      if (mode === 'live') liveRevenueInrPaise += p.amount;
      else testRevenueInrPaise += p.amount;
    }

    return {
      range,
      users: {
        total: totalUsers,
        active: activeUsers,
        suspended: suspendedUsers,
        onlineNow: onlineUsers,
        registrationsToday: regToday,
        registrationsWeek: regWeek,
        registrationsMonth: regMonth,
        freeUsers: Math.max(0, totalUsers - proUsers),
        proUsers,
        proMonthlyUsers,
        proYearlyUsers,
      },
      subscriptions: {
        active: activeSubs,
        expired: expiredSubs,
        cancelled: cancelledSubs,
      },
      payments: {
        totalTransactions: totalPaymentsCount,
        verifiedCapturedCount: capturedPayments.length,
        failedCount: failedPaymentsCount,
        refundedCount: refundedPaymentsCount,
        totalRevenueInrPaise,
        liveRevenueInrPaise,
        testRevenueInrPaise,
      },
      activity: {
        aiRequests: aiUsageAgg._count.id || 0,
        aiTokens: aiUsageAgg._sum.totalTokens || 0,
        avgLatencyMs: Math.round(aiUsageAgg._avg.latencyMs || 0),
        documentsUploaded: docsCount,
        repositoriesConnected: reposCount,
        assessmentsCompleted: assessmentsCount,
        mockInterviews: mockInterviewsCount,
        resumeAnalyses: resumeAnalysesCount,
      },
    };
  }

  static async listUsers(params: {
    search?: string;
    tier?: 'all' | 'free' | 'pro';
    status?: 'all' | 'active' | 'suspended';
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, Number(params.page || 1));
    const limit = Math.min(50, Math.max(1, Number(params.limit || 20)));
    const skip = (page - 1) * limit;

    const where: Record<string, unknown> = {};
    if (params.status && params.status !== 'all') {
      where.accountStatus = params.status;
    }
    if (params.search && params.search.trim()) {
      const q = params.search.trim();
      where.OR = [
        { email: { contains: q, mode: 'insensitive' } },
        { name: { contains: q, mode: 'insensitive' } },
        { id: { contains: q, mode: 'insensitive' } },
      ];
    }
    if (params.tier === 'pro') {
      where.entitlement = { is: { isPro: true } };
    } else if (params.tier === 'free') {
      where.OR = [
        ...(Array.isArray(where.OR) ? where.OR : []),
        { entitlement: { is: null } },
        { entitlement: { is: { isPro: false } } },
      ];
    }

    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        select: {
          id: true,
          name: true,
          email: true,
          avatarUrl: true,
          role: true,
          accountStatus: true,
          lastLoginAt: true,
          createdAt: true,
          entitlement: { select: { tier: true, isPro: true, activeUntil: true } },
          _count: {
            select: {
              conversations: true,
              documents: true,
              repositories: true,
              resumeAnalyses: true,
              mockInterviewSessions: true,
            },
          },
        },
      }),
    ]);

    return { users, total, page, limit };
  }

  static async getUserDetail(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        username: true,
        email: true,
        emailVerified: true,
        avatarUrl: true,
        developerRole: true,
        location: true,
        role: true,
        accountStatus: true,
        suspendedReason: true,
        lastLoginAt: true,
        createdAt: true,
        entitlement: true,
        subscriptions: { orderBy: { createdAt: 'desc' }, take: 5 },
        payments: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            razorpayOrderId: true,
            razorpayPaymentId: true,
            amount: true,
            currency: true,
            method: true,
            status: true,
            createdAt: true,
          },
        },
        refreshTokens: {
          where: { revokedAt: null, expiresAt: { gt: new Date() } },
          select: { id: true, createdAt: true, expiresAt: true },
        },
        securityEvents: {
          orderBy: { timestamp: 'desc' },
          take: 10,
          select: { id: true, type: true, ipAddress: true, timestamp: true },
        },
        _count: {
          select: {
            conversations: true,
            documents: true,
            repositories: true,
            assessmentSessions: true,
            mockInterviewSessions: true,
            resumeAnalyses: true,
          },
        },
      },
    });
    return user;
  }

  static async setUserStatus(
    actor: AdminAuthContext,
    targetUserId: string,
    status: 'active' | 'suspended',
    reason?: string,
    ipAddress?: string
  ) {
    await assertNotTargetingMainSuperAdmin(targetUserId);

    await prisma.user.update({
      where: { id: targetUserId },
      data: {
        accountStatus: status,
        suspendedReason: status === 'suspended' ? reason || 'Suspended by administrator' : null,
      },
    });

    if (status === 'suspended') {
      await revokeUserSessions(targetUserId);
    }

    await recordAdminAuditLog({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorLevel: actor.level,
      action: `user.${status}`,
      targetType: 'user',
      targetId: targetUserId,
      ipAddress,
      metadata: { reason },
    });
  }

  static async revokeTargetUserSessions(actor: AdminAuthContext, targetUserId: string, ipAddress?: string) {
    await assertNotTargetingMainSuperAdmin(targetUserId);
    await revokeUserSessions(targetUserId);
    await recordAdminAuditLog({
      actorId: actor.userId,
      actorEmail: actor.email,
      actorLevel: actor.level,
      action: 'user.sessions_revoked',
      targetType: 'user',
      targetId: targetUserId,
      ipAddress,
    });
  }

  static async getLivePresenceAndSessions() {
    const onlineCutoff = new Date(Date.now() - 2 * 60 * 1000);
    const [onlineUsers, activeSessions] = await Promise.all([
      prisma.userPresence.findMany({
        where: { status: 'online', lastHeartbeatAt: { gte: onlineCutoff } },
        orderBy: { lastHeartbeatAt: 'desc' },
        take: 50,
        include: {
          user: { select: { id: true, name: true, email: true, role: true, accountStatus: true } },
        },
      }),
      prisma.refreshToken.findMany({
        where: { revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          userId: true,
          createdAt: true,
          expiresAt: true,
          user: { select: { name: true, email: true, role: true } },
        },
      }),
    ]);
    return { onlineUsers, activeSessions };
  }

  static async getSubscriptionsAndPayments() {
    const [subscriptions, payments] = await Promise.all([
      prisma.subscription.findMany({
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: {
          user: { select: { id: true, name: true, email: true } },
          plan: { select: { code: true, name: true, priceInrPaise: true } },
        },
      }),
      prisma.payment.findMany({
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          razorpayOrderId: true,
          razorpayPaymentId: true,
          amount: true,
          currency: true,
          method: true,
          status: true,
          failureReason: true,
          capturedAt: true,
          createdAt: true,
          user: { select: { id: true, name: true, email: true } },
          plan: { select: { code: true, name: true } },
        },
      }),
    ]);
    return { subscriptions, payments };
  }

  static async getPlatformMonitoring() {
    const [dbOk, redisOk, aiServiceOk, providerEvents, failedAuthEvents, ingestionCounts] =
      await Promise.all([
        prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
        checkRedisHealth(),
        AIClient.health(),
        prisma.aIProviderHealthEvent.findMany({ orderBy: { createdAt: 'desc' }, take: 20 }),
        prisma.securityEvent.findMany({
          where: { type: { in: ['FAILED_LOGIN', 'LOGIN_FAILED', 'AUTH_FAILURE'] } },
          orderBy: { timestamp: 'desc' },
          take: 20,
        }),
        prisma.ingestionJob.groupBy({
          by: ['status'],
          _count: { id: true },
        }),
      ]);

    return {
      health: {
        database: dbOk ? 'healthy' : 'unhealthy',
        redis: redisOk ? 'healthy' : 'unhealthy',
        aiService: aiServiceOk ? 'healthy' : 'unreachable',
        providersConfigured: AIGateway.getConfiguredProviders(),
      },
      providerEvents,
      failedAuthEvents,
      ingestionCounts,
    };
  }

  static async listAuditLogs(page = 1, limit = 30) {
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (Math.max(1, page) - 1) * safeLimit;
    const [total, logs] = await Promise.all([
      prisma.adminAuditLog.count(),
      prisma.adminAuditLog.findMany({
        orderBy: { createdAt: 'desc' },
        skip,
        take: safeLimit,
      }),
    ]);
    return { logs, total, page, limit: safeLimit };
  }

  static async recordHeartbeat(userId: string, currentPath?: string, deviceInfo?: string) {
    await prisma.userPresence.upsert({
      where: { userId },
      update: {
        status: 'online',
        lastHeartbeatAt: new Date(),
        currentPath: currentPath || null,
        deviceInfo: deviceInfo || null,
      },
      create: {
        userId,
        status: 'online',
        lastHeartbeatAt: new Date(),
        currentPath: currentPath || null,
        deviceInfo: deviceInfo || null,
      },
    });
  }
}
