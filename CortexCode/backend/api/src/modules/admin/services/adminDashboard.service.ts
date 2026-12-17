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

function buildTimeSeriesBuckets(
  range: OverviewDateRange,
  bounds: { gte?: Date; lte?: Date },
  users: Array<{ createdAt: Date }>,
  payments: Array<{ createdAt: Date; amount: number; metadata: unknown }>,
  aiLogs: Array<{ createdAt: Date; status: string }>
) {
  const now = new Date();
  const isHourly = range === 'today' || range === 'yesterday';

  if (isHourly) {
    const baseDate = bounds.gte ? new Date(bounds.gte) : new Date(now);
    baseDate.setHours(0, 0, 0, 0);
    const buckets = Array.from({ length: 24 }, (_, hour) => ({
      key: `${String(hour).padStart(2, '0')}:00`,
      label: `${String(hour).padStart(2, '0')}:00`,
      signups: 0,
      revenuePaise: 0,
      liveRevenuePaise: 0,
      testRevenuePaise: 0,
      aiRequests: 0,
      aiErrors: 0,
    }));
    const dayStart = baseDate.getTime();
    const dayEnd = dayStart + 24 * 60 * 60 * 1000;
    for (const u of users) {
      const t = u.createdAt.getTime();
      if (t >= dayStart && t < dayEnd) buckets[u.createdAt.getHours()].signups += 1;
    }
    for (const p of payments) {
      const t = p.createdAt.getTime();
      if (t >= dayStart && t < dayEnd) {
        const h = p.createdAt.getHours();
        buckets[h].revenuePaise += p.amount;
        const mode = (p.metadata as Record<string, unknown> | null)?.mode;
        if (mode === 'live') buckets[h].liveRevenuePaise += p.amount;
        else buckets[h].testRevenuePaise += p.amount;
      }
    }
    for (const l of aiLogs) {
      const t = l.createdAt.getTime();
      if (t >= dayStart && t < dayEnd) {
        const h = l.createdAt.getHours();
        buckets[h].aiRequests += 1;
        if (l.status !== 'success') buckets[h].aiErrors += 1;
      }
    }
    return buckets;
  }

  const end = bounds.lte ? new Date(bounds.lte) : new Date(now);
  end.setHours(23, 59, 59, 999);
  const defaultDays = range === '7d' ? 7 : range === '30d' ? 30 : 14;
  const start = bounds.gte
    ? new Date(bounds.gte)
    : new Date(end.getTime() - (defaultDays - 1) * 24 * 60 * 60 * 1000);
  start.setHours(0, 0, 0, 0);

  const dayMap = new Map<
    string,
    {
      key: string;
      label: string;
      signups: number;
      revenuePaise: number;
      liveRevenuePaise: number;
      testRevenuePaise: number;
      aiRequests: number;
      aiErrors: number;
    }
  >();

  const cursor = new Date(start);
  let safety = 0;
  while (cursor.getTime() <= end.getTime() && safety < 90) {
    const key = cursor.toISOString().slice(0, 10);
    const label = cursor.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    dayMap.set(key, {
      key,
      label,
      signups: 0,
      revenuePaise: 0,
      liveRevenuePaise: 0,
      testRevenuePaise: 0,
      aiRequests: 0,
      aiErrors: 0,
    });
    cursor.setDate(cursor.getDate() + 1);
    safety += 1;
  }

  for (const u of users) {
    const b = dayMap.get(u.createdAt.toISOString().slice(0, 10));
    if (b) b.signups += 1;
  }
  for (const p of payments) {
    const b = dayMap.get(p.createdAt.toISOString().slice(0, 10));
    if (b) {
      b.revenuePaise += p.amount;
      const mode = (p.metadata as Record<string, unknown> | null)?.mode;
      if (mode === 'live') b.liveRevenuePaise += p.amount;
      else b.testRevenuePaise += p.amount;
    }
  }
  for (const l of aiLogs) {
    const b = dayMap.get(l.createdAt.toISOString().slice(0, 10));
    if (b) {
      b.aiRequests += 1;
      if (l.status !== 'success') b.aiErrors += 1;
    }
  }

  return Array.from(dayMap.values());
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
    const seriesCutoff = bounds.gte || new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);
    const seriesFilter = { createdAt: { gte: seriesCutoff, ...(bounds.lte ? { lte: bounds.lte } : {}) } };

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
      seriesUsers,
      seriesAiLogs,
      aiBreakdownRaw,
      recentSecurityEvents,
      recentPaymentsFeed,
      recentAuditFeed,
      dbOk,
      redisOk,
      aiServiceOk,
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
        select: { amount: true, metadata: true, createdAt: true },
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
      prisma.user.findMany({ where: seriesFilter, select: { createdAt: true }, take: 2000 }),
      prisma.usageLog.findMany({ where: seriesFilter, select: { createdAt: true, status: true }, take: 5000 }),
      prisma.usageLog.groupBy({
        by: ['provider', 'model', 'status'],
        where: createdAtFilter,
        _count: { id: true },
        _sum: { totalTokens: true, estimatedCost: true },
        _avg: { latencyMs: true },
      }),
      prisma.securityEvent.findMany({
        orderBy: { timestamp: 'desc' },
        take: 8,
        select: {
          id: true,
          type: true,
          success: true,
          ipAddress: true,
          timestamp: true,
          user: { select: { email: true, name: true } },
        },
      }),
      prisma.payment.findMany({
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: {
          id: true,
          amount: true,
          currency: true,
          status: true,
          method: true,
          createdAt: true,
          metadata: true,
          user: { select: { email: true, name: true } },
          plan: { select: { name: true } },
        },
      }),
      prisma.adminAuditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 6,
        select: { id: true, action: true, actorEmail: true, outcome: true, createdAt: true },
      }),
      prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
      checkRedisHealth(),
      AIClient.health(),
    ]);

    const aiModelMap = new Map<
      string,
      { provider: string; model: string; requests: number; errors: number; tokens: number; latencyWeighted: number }
    >();
    let aiErrorCount = 0;
    for (const row of aiBreakdownRaw) {
      const key = `${row.provider}::${row.model}`;
      const existing = aiModelMap.get(key) || {
        provider: row.provider,
        model: row.model,
        requests: 0,
        errors: 0,
        tokens: 0,
        latencyWeighted: 0,
      };
      const count = row._count.id || 0;
      existing.requests += count;
      if (row.status !== 'success') {
        existing.errors += count;
        aiErrorCount += count;
      }
      existing.tokens += row._sum.totalTokens || 0;
      existing.latencyWeighted += (row._avg.latencyMs || 0) * count;
      aiModelMap.set(key, existing);
    }
    const aiBreakdown = Array.from(aiModelMap.values())
      .map((item) => ({
        provider: item.provider,
        model: item.model,
        requests: item.requests,
        errors: item.errors,
        tokens: item.tokens,
        avgLatencyMs: item.requests > 0 ? Math.round(item.latencyWeighted / item.requests) : 0,
      }))
      .sort((a, b) => b.requests - a.requests);

    const recentActivity = [
      ...recentPaymentsFeed.map((p) => ({
        id: `pay-${p.id}`,
        category: 'payment' as const,
        title: `Payment ${p.status} · ₹${(p.amount / 100).toFixed(0)} (${p.plan?.name || 'Plan'})`,
        actor: p.user?.email || 'Unknown user',
        status: p.status,
        meta: ((p.metadata as Record<string, unknown> | null)?.mode === 'live' ? 'LIVE' : 'TEST') + (p.method ? ` · ${p.method}` : ''),
        timestamp: p.createdAt,
      })),
      ...recentSecurityEvents.map((s) => ({
        id: `sec-${s.id}`,
        category: 'security' as const,
        title: s.type.replace(/_/g, ' '),
        actor: s.user?.email || 'Unknown user',
        status: s.success ? 'success' : 'failed',
        meta: s.ipAddress || 'IP unavailable',
        timestamp: s.timestamp,
      })),
      ...recentAuditFeed.map((a) => ({
        id: `aud-${a.id}`,
        category: 'admin' as const,
        title: a.action,
        actor: a.actorEmail,
        status: a.outcome,
        meta: 'Admin audit',
        timestamp: a.createdAt,
      })),
    ]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 15);

    const charts = buildTimeSeriesBuckets(range, bounds, seriesUsers, capturedPayments, seriesAiLogs);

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
        aiErrors: aiErrorCount,
        aiTokens: aiUsageAgg._sum.totalTokens || 0,
        avgLatencyMs: Math.round(aiUsageAgg._avg.latencyMs || 0),
        documentsUploaded: docsCount,
        repositoriesConnected: reposCount,
        assessmentsCompleted: assessmentsCount,
        mockInterviews: mockInterviewsCount,
        resumeAnalyses: resumeAnalysesCount,
      },
      charts,
      aiBreakdown,
      recentActivity,
      health: {
        database: dbOk ? 'healthy' : 'unhealthy',
        redis: redisOk ? 'healthy' : 'unhealthy',
        aiService: aiServiceOk ? 'healthy' : 'unreachable',
        providersConfigured: AIGateway.getConfiguredProviders(),
      },
    };
  }

  static async listUsers(params: {
    search?: string;
    tier?: 'all' | 'free' | 'pro' | 'pro_monthly' | 'pro_yearly';
    status?: 'all' | 'active' | 'suspended';
    sortBy?: 'createdAt' | 'lastLoginAt' | 'name' | 'email';
    sortOrder?: 'asc' | 'desc';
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
    } else if (params.tier === 'pro_monthly') {
      where.entitlement = { is: { isPro: true, planCode: 'pro_monthly' } };
    } else if (params.tier === 'pro_yearly') {
      where.entitlement = { is: { isPro: true, planCode: 'pro_yearly' } };
    } else if (params.tier === 'free') {
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        {
          OR: [
            { entitlement: { is: null } },
            { entitlement: { is: { isPro: false } } },
          ],
        },
      ];
    }

    const allowedSort = ['createdAt', 'lastLoginAt', 'name', 'email'] as const;
    const sortBy = allowedSort.includes(params.sortBy as any) ? params.sortBy! : 'createdAt';
    const sortOrder = params.sortOrder === 'asc' ? 'asc' : 'desc';

    const [total, users] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        orderBy: { [sortBy]: sortOrder },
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
          entitlement: { select: { tier: true, planCode: true, isPro: true, activeUntil: true } },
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

  static async getSubscriptionsAndPayments(params?: {
    range?: OverviewDateRange;
    from?: string;
    to?: string;
    status?: string;
    mode?: 'all' | 'live' | 'test';
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, Number(params?.page || 1));
    const limit = Math.min(50, Math.max(1, Number(params?.limit || 25)));
    const skip = (page - 1) * limit;
    const bounds = resolveDateBounds(params?.range || 'all', params?.from, params?.to);
    const createdAtFilter = bounds.gte || bounds.lte ? { createdAt: bounds } : {};

    const paymentWhere: Record<string, unknown> = { ...createdAtFilter };
    if (params?.status && params.status !== 'all') {
      paymentWhere.status = params.status;
    }
    if (params?.search && params.search.trim()) {
      const q = params.search.trim();
      paymentWhere.OR = [
        { razorpayOrderId: { contains: q, mode: 'insensitive' } },
        { razorpayPaymentId: { contains: q, mode: 'insensitive' } },
        { user: { is: { email: { contains: q, mode: 'insensitive' } } } },
        { user: { is: { name: { contains: q, mode: 'insensitive' } } } },
      ];
    }

    const [subscriptions, paymentsRaw, totalPayments, capturedForSummary, failedCount, refundedCount, proMonthlyActive, proYearlyActive] =
      await Promise.all([
        prisma.subscription.findMany({
          orderBy: { createdAt: 'desc' },
          take: 50,
          include: {
            user: { select: { id: true, name: true, email: true } },
            plan: { select: { code: true, name: true, priceInrPaise: true } },
          },
        }),
        prisma.payment.findMany({
          where: paymentWhere,
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
          select: {
            id: true,
            razorpayOrderId: true,
            razorpayPaymentId: true,
            amount: true,
            currency: true,
            method: true,
            status: true,
            failureReason: true,
            metadata: true,
            capturedAt: true,
            createdAt: true,
            user: { select: { id: true, name: true, email: true } },
            plan: { select: { code: true, name: true } },
          },
        }),
        prisma.payment.count({ where: paymentWhere }),
        prisma.payment.findMany({
          where: { status: 'captured', ...createdAtFilter },
          select: { amount: true, metadata: true },
        }),
        prisma.payment.count({ where: { status: 'failed', ...createdAtFilter } }),
        prisma.payment.count({ where: { status: 'refunded', ...createdAtFilter } }),
        prisma.userEntitlement.count({ where: { isPro: true, planCode: 'pro_monthly' } }),
        prisma.userEntitlement.count({ where: { isPro: true, planCode: 'pro_yearly' } }),
      ]);

    const payments = paymentsRaw
      .map((p) => ({
        ...p,
        mode: (p.metadata as Record<string, unknown> | null)?.mode === 'live' ? 'live' : 'test',
      }))
      .filter((p) => {
        if (!params?.mode || params.mode === 'all') return true;
        return p.mode === params.mode;
      });

    let capturedRevenuePaise = 0;
    let liveRevenuePaise = 0;
    let testRevenuePaise = 0;
    for (const c of capturedForSummary) {
      capturedRevenuePaise += c.amount;
      const mode = (c.metadata as Record<string, unknown> | null)?.mode;
      if (mode === 'live') liveRevenuePaise += c.amount;
      else testRevenuePaise += c.amount;
    }

    return {
      subscriptions,
      payments,
      totalPayments,
      page,
      limit,
      summary: {
        capturedCount: capturedForSummary.length,
        failedCount,
        refundedCount,
        capturedRevenuePaise,
        liveRevenuePaise,
        testRevenuePaise,
        proMonthlyActive,
        proYearlyActive,
      },
    };
  }

  static async getPlatformMonitoring() {
    const [dbOk, redisOk, aiServiceOk, providerEvents, failedAuthEvents, ingestionCounts, recentIngestionJobs, usageGrouped] =
      await Promise.all([
        prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
        checkRedisHealth(),
        AIClient.health(),
        prisma.aIProviderHealthEvent.findMany({ orderBy: { createdAt: 'desc' }, take: 25 }),
        prisma.securityEvent.findMany({
          where: { type: { in: ['FAILED_LOGIN', 'LOGIN_FAILED', 'AUTH_FAILURE'] } },
          orderBy: { timestamp: 'desc' },
          take: 25,
          include: { user: { select: { email: true } } },
        }),
        prisma.ingestionJob.groupBy({
          by: ['status'],
          _count: { id: true },
        }),
        prisma.ingestionJob.findMany({
          orderBy: { createdAt: 'desc' },
          take: 20,
          select: {
            id: true,
            moduleType: true,
            status: true,
            progress: true,
            error: true,
            createdAt: true,
            completedAt: true,
          },
        }),
        prisma.usageLog.groupBy({
          by: ['provider', 'model', 'status'],
          _count: { id: true },
          _sum: { totalTokens: true, estimatedCost: true },
          _avg: { latencyMs: true },
        }),
      ]);

    const modelMap = new Map<
      string,
      { provider: string; model: string; requests: number; errors: number; tokens: number; latencyWeighted: number }
    >();
    for (const row of usageGrouped) {
      const key = `${row.provider}::${row.model}`;
      const cur = modelMap.get(key) || {
        provider: row.provider,
        model: row.model,
        requests: 0,
        errors: 0,
        tokens: 0,
        latencyWeighted: 0,
      };
      const count = row._count.id || 0;
      cur.requests += count;
      if (row.status !== 'success') cur.errors += count;
      cur.tokens += row._sum.totalTokens || 0;
      cur.latencyWeighted += (row._avg.latencyMs || 0) * count;
      modelMap.set(key, cur);
    }

    return {
      health: {
        database: dbOk ? 'healthy' : 'unhealthy',
        redis: redisOk ? 'healthy' : 'unhealthy',
        aiService: aiServiceOk ? 'healthy' : 'unreachable',
        providersConfigured: AIGateway.getConfiguredProviders(),
      },
      aiModelStats: Array.from(modelMap.values())
        .map((m) => ({
          provider: m.provider,
          model: m.model,
          requests: m.requests,
          errors: m.errors,
          tokens: m.tokens,
          avgLatencyMs: m.requests > 0 ? Math.round(m.latencyWeighted / m.requests) : 0,
        }))
        .sort((a, b) => b.requests - a.requests),
      providerEvents,
      failedAuthEvents,
      ingestionCounts,
      recentIngestionJobs,
    };
  }

  static async listAuditLogs(page = 1, limit = 30, action?: string) {
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (Math.max(1, page) - 1) * safeLimit;
    const where = action && action.trim() ? { action: { contains: action.trim(), mode: 'insensitive' as const } } : {};
    const [total, logs] = await Promise.all([
      prisma.adminAuditLog.count({ where }),
      prisma.adminAuditLog.findMany({
        where,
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
