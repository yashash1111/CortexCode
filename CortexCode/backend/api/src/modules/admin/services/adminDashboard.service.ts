import { Prisma } from '@prisma/client';
import { classifyMessageContentType } from '../../chat/services/conversation.service';
import prisma from '../../../config/prisma';
import { checkRedisHealth, checkRedisHealthDetailed } from '../../../config/redis';
import { getRedisQueueMetrics } from '../../../jobs/workers/workerManager';
import { reportInfraHealthState, getNonBlockingInfraSnapshot } from './infraHealthMonitor';
import { AIClient } from '../../ai/services/ai.client';
import { AIGateway } from '../../ai/services/aiGateway';
import { buildPaymentReceiptPdf } from '../../billing/receiptPdf';
import { revokeUserSessions } from '../../users/services/securityService';
import {
  assertNotTargetingMainSuperAdmin,
  isMainSuperAdminEmail,
  MAIN_SUPER_ADMIN_EMAIL,
  type AdminAuthContext,
} from './adminHierarchy';
import { recordAdminAuditLog } from './adminManagement.service';
import { NotificationService } from '../../notifications/services/notification.service';
import { buildSecurityEventEmail } from '../../notifications/services/emailTemplates';
import {
  disconnectUserSockets,
  emitRealtimeEvent,
  getActiveSocketCountForUser,
  registerRealtimeCacheInvalidator,
} from '../../realtime/socket.service';

export type OverviewDateRange = 'all' | 'today' | 'yesterday' | '7d' | '30d' | 'custom';

const NON_GENUINE_EMAIL_DOMAINS = [
  '@example.invalid',
  '@example.com',
  '@example.org',
  '@example.net',
  '@test.local',
  '@mailinator.com',
  '@localhost',
];

const NON_GENUINE_EXACT_EMAILS = ['guest@cortexcode.ai'];

const NON_GENUINE_EMAIL_PREFIXES = [
  'qa-test-',
  'test-user-',
  'dummy-',
  'mock-',
  'fake-',
  'seed-',
];

export function isGenuineUserEmail(email?: string | null): boolean {
  const normalized = (email || '').trim().toLowerCase();
  if (!normalized || !normalized.includes('@')) return false;
  if (NON_GENUINE_EXACT_EMAILS.includes(normalized)) return false;
  if (NON_GENUINE_EMAIL_DOMAINS.some((domain) => normalized.endsWith(domain))) return false;
  if (NON_GENUINE_EMAIL_PREFIXES.some((prefix) => normalized.startsWith(prefix))) return false;
  return true;
}

export function buildGenuineUserWhere(): Prisma.UserWhereInput {
  return {
    accountStatus: { not: 'deleted' },
    NOT: [
      ...NON_GENUINE_EXACT_EMAILS.map((email) => ({
        email: { equals: email, mode: 'insensitive' as const },
      })),
      ...NON_GENUINE_EMAIL_DOMAINS.map((domain) => ({
        email: { endsWith: domain, mode: 'insensitive' as const },
      })),
      ...NON_GENUINE_EMAIL_PREFIXES.map((prefix) => ({
        email: { startsWith: prefix, mode: 'insensitive' as const },
      })),
    ],
    OR: [
      { passwordHash: { not: null } },
      { githubAccount: { isNot: null } },
      { securityEvents: { some: { success: true } } },
    ],
  };
}

function resolveDateBounds(range: OverviewDateRange = 'all', from?: string, to?: string): { gte?: Date; lte?: Date } {
  const now = new Date();
  if (range === 'today') {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
    return { gte: start, lte: now };
  }
  if (range === 'yesterday') {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1, 0, 0, 0, 0));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1, 23, 59, 59, 999));
    return { gte: start, lte: end };
  }
  if (range === '7d') {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6, 0, 0, 0, 0));
    return { gte: start, lte: now };
  }
  if (range === '30d') {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29, 0, 0, 0, 0));
    return { gte: start, lte: now };
  }
  if (range === 'custom') {
    const bounds: { gte?: Date; lte?: Date } = {};
    if (from) {
      const parsedFrom = /^\d{4}-\d{2}-\d{2}$/.test(from.trim())
        ? new Date(`${from.trim()}T00:00:00.000Z`)
        : new Date(from);
      if (Number.isNaN(parsedFrom.getTime())) {
        const err = new Error('Invalid custom start date.');
        (err as any).status = 400;
        throw err;
      }
      bounds.gte = parsedFrom;
    }
    if (to) {
      const parsedTo = /^\d{4}-\d{2}-\d{2}$/.test(to.trim())
        ? new Date(`${to.trim()}T23:59:59.999Z`)
        : new Date(to);
      if (Number.isNaN(parsedTo.getTime())) {
        const err = new Error('Invalid custom end date.');
        (err as any).status = 400;
        throw err;
      }
      bounds.lte = parsedTo;
    }
    if (bounds.gte && bounds.lte && bounds.gte.getTime() > bounds.lte.getTime()) {
      const err = new Error('Invalid custom date range: start date must be on or before end date.');
      (err as any).status = 400;
      throw err;
    }
    return bounds;
  }
  return {};
}

type ChartGranularity = 'hourly' | 'daily' | 'weekly' | 'monthly';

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
    const baseDate = bounds.gte
      ? new Date(Date.UTC(bounds.gte.getUTCFullYear(), bounds.gte.getUTCMonth(), bounds.gte.getUTCDate(), 0, 0, 0, 0))
      : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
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
      if (t >= dayStart && t < dayEnd) buckets[u.createdAt.getUTCHours()].signups += 1;
    }
    for (const p of payments) {
      const t = p.createdAt.getTime();
      if (t >= dayStart && t < dayEnd) {
        const h = p.createdAt.getUTCHours();
        buckets[h].revenuePaise += p.amount;
        const mode = (p.metadata as Record<string, unknown> | null)?.mode;
        if (mode === 'live') buckets[h].liveRevenuePaise += p.amount;
        else buckets[h].testRevenuePaise += p.amount;
      }
    }
    for (const l of aiLogs) {
      const t = l.createdAt.getTime();
      if (t >= dayStart && t < dayEnd) {
        const h = l.createdAt.getUTCHours();
        buckets[h].aiRequests += 1;
        if (l.status !== 'success') buckets[h].aiErrors += 1;
      }
    }
    return {
      buckets,
      granularity: 'hourly' as ChartGranularity,
      startIso: baseDate.toISOString(),
      endIso: (bounds.lte || now).toISOString(),
    };
  }

  const end = bounds.lte
    ? new Date(Date.UTC(bounds.lte.getUTCFullYear(), bounds.lte.getUTCMonth(), bounds.lte.getUTCDate(), 23, 59, 59, 999))
    : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 23, 59, 59, 999));

  let start: Date;
  if (bounds.gte) {
    start = new Date(Date.UTC(bounds.gte.getUTCFullYear(), bounds.gte.getUTCMonth(), bounds.gte.getUTCDate(), 0, 0, 0, 0));
  } else if (range === 'all') {
    // Derive earliest real record timestamp across users, payments, and AI logs (fallback: last 6 months)
    const allDates = [
      ...users.map((u) => u.createdAt.getTime()),
      ...payments.map((p) => p.createdAt.getTime()),
      ...aiLogs.map((l) => l.createdAt.getTime()),
    ];
    const earliest = allDates.length > 0 ? Math.min(...allDates) : Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1);
    const earliestDate = new Date(earliest);
    start = new Date(Date.UTC(earliestDate.getUTCFullYear(), earliestDate.getUTCMonth(), 1, 0, 0, 0, 0));
  } else {
    const defaultDays = range === '7d' ? 7 : 30;
    start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate() - (defaultDays - 1), 0, 0, 0, 0));
  }

  const spanDays = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)));
  const granularity: ChartGranularity =
    range === 'all' || spanDays > 180 ? 'monthly' : spanDays > 60 ? 'weekly' : 'daily';

  const bucketMap = new Map<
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

  const getKeyForDate = (d: Date): string => {
    if (granularity === 'monthly') {
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    }
    if (granularity === 'weekly') {
      const diffDays = Math.floor((d.getTime() - start.getTime()) / (24 * 60 * 60 * 1000));
      const weekIdx = Math.max(0, Math.floor(diffDays / 7));
      const weekStart = new Date(start.getTime() + weekIdx * 7 * 24 * 60 * 60 * 1000);
      return weekStart.toISOString().slice(0, 10);
    }
    return d.toISOString().slice(0, 10);
  };

  if (granularity === 'monthly') {
    const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1));
    let safety = 0;
    while (cursor.getTime() <= end.getTime() && safety < 24) {
      const key = `${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, '0')}`;
      const label = cursor.toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });
      bucketMap.set(key, {
        key,
        label,
        signups: 0,
        revenuePaise: 0,
        liveRevenuePaise: 0,
        testRevenuePaise: 0,
        aiRequests: 0,
        aiErrors: 0,
      });
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
      safety += 1;
    }
  } else if (granularity === 'weekly') {
    const cursor = new Date(start);
    let safety = 0;
    while (cursor.getTime() <= end.getTime() && safety < 30) {
      const key = cursor.toISOString().slice(0, 10);
      const label = cursor.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
      bucketMap.set(key, {
        key,
        label,
        signups: 0,
        revenuePaise: 0,
        liveRevenuePaise: 0,
        testRevenuePaise: 0,
        aiRequests: 0,
        aiErrors: 0,
      });
      cursor.setUTCDate(cursor.getUTCDate() + 7);
      safety += 1;
    }
  } else {
    const cursor = new Date(start);
    let safety = 0;
    while (cursor.getTime() <= end.getTime() && safety < 65) {
      const key = cursor.toISOString().slice(0, 10);
      const label = cursor.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', timeZone: 'UTC' });
      bucketMap.set(key, {
        key,
        label,
        signups: 0,
        revenuePaise: 0,
        liveRevenuePaise: 0,
        testRevenuePaise: 0,
        aiRequests: 0,
        aiErrors: 0,
      });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      safety += 1;
    }
  }

  for (const u of users) {
    const b = bucketMap.get(getKeyForDate(u.createdAt));
    if (b) b.signups += 1;
  }
  for (const p of payments) {
    const b = bucketMap.get(getKeyForDate(p.createdAt));
    if (b) {
      b.revenuePaise += p.amount;
      const mode = (p.metadata as Record<string, unknown> | null)?.mode;
      if (mode === 'live') b.liveRevenuePaise += p.amount;
      else b.testRevenuePaise += p.amount;
    }
  }
  for (const l of aiLogs) {
    const b = bucketMap.get(getKeyForDate(l.createdAt));
    if (b) {
      b.aiRequests += 1;
      if (l.status !== 'success') b.aiErrors += 1;
    }
  }

  return {
    buckets: Array.from(bucketMap.values()),
    granularity,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
  };
}

export class AdminDashboardService {
  private static overviewCache = new Map<string, { data: unknown; expiresAt: number }>();
  private static overviewInFlight = new Map<string, Promise<any>>();
  private static readonly OVERVIEW_CACHE_TTL_MS = 15_000;
  private static readonly MAX_CACHE_ENTRIES = 20;

  static invalidateOverviewCache(): void {
    AdminDashboardService.overviewCache.clear();
  }

  static async getOverviewMetrics(params?: { range?: OverviewDateRange; from?: string; to?: string }) {
    const range = params?.range || 'all';
    const cacheKey = `${range}|${params?.from || ''}|${params?.to || ''}`;
    const cached = AdminDashboardService.overviewCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data as any;
    }
    const existingInFlight = AdminDashboardService.overviewInFlight.get(cacheKey);
    if (existingInFlight) {
      return existingInFlight;
    }

    const workPromise = AdminDashboardService.computeOverviewMetrics(range, cacheKey, params?.from, params?.to)
      .finally(() => {
        AdminDashboardService.overviewInFlight.delete(cacheKey);
      });
    AdminDashboardService.overviewInFlight.set(cacheKey, workPromise);
    return workPromise;
  }

  private static async computeOverviewMetrics(
    range: OverviewDateRange,
    cacheKey: string,
    from?: string,
    to?: string
  ) {
    const now = new Date();
    const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));
    const startOfWeek = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 6, 0, 0, 0, 0));
    const startOfMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
    const onlineCutoff = new Date(now.getTime() - 2 * 60 * 1000); // 2-minute heartbeat window
    const bounds = resolveDateBounds(range, from, to);
    const createdAtFilter = bounds.gte || bounds.lte ? { createdAt: bounds } : {};
    const startedAtFilter = bounds.gte || bounds.lte ? { startedAt: bounds } : {};
    const capturedAtFilter = bounds.gte || bounds.lte ? { createdAt: bounds } : {};
    const seriesFilter = bounds.gte || bounds.lte ? { createdAt: bounds } : {};

    const genuineWhere = buildGenuineUserWhere();
    const rangeGte = bounds.gte ?? new Date(0);
    const rangeLte = bounds.lte ?? new Date('9999-12-31T23:59:59.999Z');
    const isAllRange = !bounds.gte && !bounds.lte;

    const [
      userCountsRows,
      onlineUsers,
      entitlementGroups,
      subscriptionGroups,
      newSubsInRange,
      capturedPayments,
      paymentStatusGroups,
      docsCount,
      reposCount,
      assessmentsCount,
      mockInterviewGroups,
      resumeAnalysisGroups,
      lifetimeDocsCountRaw,
      lifetimeReposCountRaw,
      lifetimeAssessmentsCountRaw,
      lifetimeMockInterviewsCompletedRaw,
      lifetimeResumeAnalysesCompletedRaw,
      seriesUsers,
      seriesAiLogs,
      aiBreakdownRaw,
      recentSecurityEvents,
      recentPaymentsFeed,
      recentAuditFeed,
      dbOk,
      infraSnapshot,
    ] = await Promise.all([
      prisma.$queryRaw<
        Array<{
          total: number;
          active: number;
          suspended: number;
          in_range: number;
          today: number;
          week: number;
          month: number;
        }>
      >(Prisma.sql`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE "accountStatus" = 'active')::int AS active,
          COUNT(*) FILTER (WHERE "accountStatus" = 'suspended')::int AS suspended,
          COUNT(*) FILTER (WHERE "createdAt" >= ${rangeGte} AND "createdAt" <= ${rangeLte})::int AS in_range,
          COUNT(*) FILTER (WHERE "createdAt" >= ${startOfToday})::int AS today,
          COUNT(*) FILTER (WHERE "createdAt" >= ${startOfWeek})::int AS week,
          COUNT(*) FILTER (WHERE "createdAt" >= ${startOfMonth})::int AS month
        FROM "User"
        WHERE "accountStatus" <> 'deleted'
          AND LOWER("email") <> 'guest@cortexcode.ai'
          AND LOWER("email") !~ '@(example\\.invalid|example\\.com|example\\.org|example\\.net|test\\.local|mailinator\\.com|localhost)$'
          AND LOWER("email") !~ '^(qa-test-|test-user-|dummy-|mock-|fake-|seed-)'
      `),
      prisma.userPresence.count({
        where: { status: 'online', lastHeartbeatAt: { gte: onlineCutoff }, user: genuineWhere },
      }),
      prisma.userEntitlement.groupBy({
        by: ['planCode'],
        where: { isPro: true, user: genuineWhere },
        _count: { id: true },
      }),
      prisma.subscription.groupBy({
        by: ['status'],
        where: { user: genuineWhere },
        _count: { id: true },
      }),
      prisma.subscription.count({ where: { user: genuineWhere, ...createdAtFilter } }),
      prisma.payment.findMany({
        where: { status: 'captured', user: genuineWhere, ...capturedAtFilter },
        select: { amount: true, metadata: true, createdAt: true },
      }),
      prisma.payment.groupBy({
        by: ['status'],
        where: { user: genuineWhere, ...createdAtFilter },
        _count: { id: true },
      }),
      prisma.document.count({ where: createdAtFilter }),
      prisma.repository.count({ where: createdAtFilter }),
      prisma.assessmentSession.count({
        where: { submittedAt: { not: null }, ...startedAtFilter },
      }),
      prisma.mockInterviewSession.groupBy({
        by: ['status'],
        where: createdAtFilter,
        _count: { id: true },
      }),
      prisma.resumeAnalysis.groupBy({
        by: ['status'],
        where: createdAtFilter,
        _count: { id: true },
      }),
      isAllRange ? Promise.resolve<number | null>(null) : prisma.document.count(),
      isAllRange ? Promise.resolve<number | null>(null) : prisma.repository.count(),
      isAllRange ? Promise.resolve<number | null>(null) : prisma.assessmentSession.count({ where: { submittedAt: { not: null } } }),
      isAllRange ? Promise.resolve<number | null>(null) : prisma.mockInterviewSession.count({ where: { status: 'completed' } }),
      isAllRange ? Promise.resolve<number | null>(null) : prisma.resumeAnalysis.count({ where: { status: 'completed' } }),
      prisma.user.findMany({ where: { AND: [genuineWhere, seriesFilter] }, select: { createdAt: true }, take: 5000 }),
      prisma.usageLog.findMany({ where: seriesFilter, select: { createdAt: true, status: true }, take: 10000 }),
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
      getNonBlockingInfraSnapshot(250),
    ]);

    const uc = userCountsRows[0] || { total: 0, active: 0, suspended: 0, in_range: 0, today: 0, week: 0, month: 0 };
    const totalUsers = uc.total || 0;
    const activeUsers = uc.active || 0;
    const suspendedUsers = uc.suspended || 0;
    const newRegistrationsInRange = uc.in_range || 0;
    const regToday = uc.today || 0;
    const regWeek = uc.week || 0;
    const regMonth = uc.month || 0;

    let proUsers = 0;
    let proMonthlyUsers = 0;
    let proYearlyUsers = 0;
    for (const row of entitlementGroups) {
      const c = row._count.id || 0;
      proUsers += c;
      if (row.planCode === 'pro_monthly') proMonthlyUsers += c;
      else if (row.planCode === 'pro_yearly') proYearlyUsers += c;
    }

    let activeSubs = 0;
    let expiredSubs = 0;
    let cancelledSubs = 0;
    for (const row of subscriptionGroups) {
      const c = row._count.id || 0;
      if (row.status === 'active') activeSubs += c;
      else if (row.status === 'expired') expiredSubs += c;
      else if (row.status === 'cancelled') cancelledSubs += c;
    }

    let failedPaymentsCount = 0;
    let refundedPaymentsCount = 0;
    let totalPaymentsCount = 0;
    for (const row of paymentStatusGroups) {
      const c = row._count.id || 0;
      totalPaymentsCount += c;
      if (row.status === 'failed') failedPaymentsCount += c;
      else if (row.status === 'refunded') refundedPaymentsCount += c;
    }

    let mockInterviewsCount = 0;
    let mockInterviewsCompletedCount = 0;
    for (const row of mockInterviewGroups) {
      const c = row._count.id || 0;
      mockInterviewsCount += c;
      if (row.status === 'completed') mockInterviewsCompletedCount += c;
    }

    let resumeAnalysesCount = 0;
    let resumeAnalysesCompletedCount = 0;
    for (const row of resumeAnalysisGroups) {
      const c = row._count.id || 0;
      resumeAnalysesCount += c;
      if (row.status === 'completed') resumeAnalysesCompletedCount += c;
    }

    const lifetimeDocsCount = lifetimeDocsCountRaw ?? docsCount;
    const lifetimeReposCount = lifetimeReposCountRaw ?? reposCount;
    const lifetimeAssessmentsCount = lifetimeAssessmentsCountRaw ?? assessmentsCount;
    const lifetimeMockInterviewsCompleted = lifetimeMockInterviewsCompletedRaw ?? mockInterviewsCompletedCount;
    const lifetimeResumeAnalysesCompleted = lifetimeResumeAnalysesCompletedRaw ?? resumeAnalysesCompletedCount;

    const aiModelMap = new Map<
      string,
      { provider: string; model: string; requests: number; errors: number; tokens: number; latencyWeighted: number }
    >();
    let aiTotalRequests = 0;
    let aiTotalTokens = 0;
    let aiTotalLatencyWeighted = 0;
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
      const rowTokens = row._sum.totalTokens || 0;
      const rowLatency = (row._avg.latencyMs || 0) * count;
      aiTotalRequests += count;
      aiTotalTokens += rowTokens;
      aiTotalLatencyWeighted += rowLatency;
      existing.requests += count;
      if (row.status !== 'success') {
        existing.errors += count;
        aiErrorCount += count;
      }
      existing.tokens += rowTokens;
      existing.latencyWeighted += rowLatency;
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

    const timeSeries = buildTimeSeriesBuckets(range, bounds, seriesUsers, capturedPayments, seriesAiLogs);

    let totalRevenueInrPaise = 0;
    let liveRevenueInrPaise = 0;
    let testRevenueInrPaise = 0;
    for (const p of capturedPayments) {
      totalRevenueInrPaise += p.amount;
      const mode = (p.metadata as Record<string, unknown> | null)?.mode;
      if (mode === 'live') liveRevenueInrPaise += p.amount;
      else testRevenueInrPaise += p.amount;
    }

    const resultPayload = {
      range,
      dateWindow: {
        range,
        startIso: timeSeries.startIso,
        endIso: timeSeries.endIso,
        granularity: timeSeries.granularity,
        timezone: 'UTC',
      },
      users: {
        total: totalUsers,
        active: activeUsers,
        suspended: suspendedUsers,
        onlineNow: onlineUsers,
        newRegistrationsInRange,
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
        newInRange: newSubsInRange,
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
        aiRequests: aiTotalRequests,
        aiErrors: aiErrorCount,
        aiTokens: aiTotalTokens,
        avgLatencyMs: aiTotalRequests > 0 ? Math.round(aiTotalLatencyWeighted / aiTotalRequests) : 0,
        documentsUploaded: docsCount,
        repositoriesConnected: reposCount,
        assessmentsCompleted: assessmentsCount,
        mockInterviews: mockInterviewsCount,
        mockInterviewsCompleted: mockInterviewsCompletedCount,
        resumeAnalyses: resumeAnalysesCount,
        resumeAnalysesCompleted: resumeAnalysesCompletedCount,
      },
      lifetimeActivity: {
        documentsUploaded: lifetimeDocsCount,
        repositoriesConnected: lifetimeReposCount,
        assessmentsCompleted: lifetimeAssessmentsCount,
        mockInterviewsCompleted: lifetimeMockInterviewsCompleted,
        resumeAnalysesCompleted: lifetimeResumeAnalysesCompleted,
      },
      charts: timeSeries.buckets,
      aiBreakdown,
      recentActivity,
      health: {
        database: dbOk ? 'healthy' : 'unhealthy',
        redis: infraSnapshot.redis,
        aiService: infraSnapshot.aiService,
        checkedAt: infraSnapshot.checkedAt,
        providersConfigured: AIGateway.getConfiguredProviders(),
      },
    };

    if (AdminDashboardService.overviewCache.size >= AdminDashboardService.MAX_CACHE_ENTRIES) {
      const oldestKey = AdminDashboardService.overviewCache.keys().next().value;
      if (oldestKey) AdminDashboardService.overviewCache.delete(oldestKey);
    }
    AdminDashboardService.overviewCache.set(cacheKey, {
      data: resultPayload,
      expiresAt: Date.now() + AdminDashboardService.OVERVIEW_CACHE_TTL_MS,
    });
    return resultPayload;
  }

  static async listUsers(params: {
    search?: string;
    tier?: 'all' | 'free' | 'pro' | 'pro_monthly' | 'pro_yearly';
    status?: 'all' | 'active' | 'suspended';
    verified?: 'all' | 'verified' | 'unverified';
    sortBy?: 'createdAt' | 'lastLoginAt' | 'name' | 'email';
    sortOrder?: 'asc' | 'desc';
    page?: number;
    limit?: number;
    includeMainSuperAdmin?: boolean;
  }) {
    const page = Math.max(1, Number(params.page || 1));
    const limit = Math.min(50, Math.max(1, Number(params.limit || 20)));
    const skip = (page - 1) * limit;

    const filters: Prisma.UserWhereInput[] = [buildGenuineUserWhere()];
    if (!params.includeMainSuperAdmin) {
      filters.push({ NOT: { email: { equals: MAIN_SUPER_ADMIN_EMAIL, mode: 'insensitive' } } });
    }

    if (params.status && params.status !== 'all') {
      filters.push({ accountStatus: params.status });
    }
    if (params.verified === 'verified') {
      filters.push({ emailVerified: true });
    } else if (params.verified === 'unverified') {
      filters.push({ emailVerified: false });
    }
    if (params.search && params.search.trim()) {
      const q = params.search.trim();
      filters.push({
        OR: [
          { email: { contains: q, mode: 'insensitive' } },
          { name: { contains: q, mode: 'insensitive' } },
          { username: { contains: q, mode: 'insensitive' } },
          { id: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    if (params.tier === 'pro') {
      filters.push({ entitlement: { is: { isPro: true } } });
    } else if (params.tier === 'pro_monthly') {
      filters.push({ entitlement: { is: { isPro: true, planCode: 'pro_monthly' } } });
    } else if (params.tier === 'pro_yearly') {
      filters.push({ entitlement: { is: { isPro: true, planCode: 'pro_yearly' } } });
    } else if (params.tier === 'free') {
      filters.push({
        OR: [
          { entitlement: { is: null } },
          { entitlement: { is: { isPro: false } } },
        ],
      });
    }

    const where: Prisma.UserWhereInput = { AND: filters };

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
          username: true,
          email: true,
          emailVerified: true,
          avatarUrl: true,
          phone: true,
          developerRole: true,
          location: true,
          role: true,
          accountStatus: true,
          lastLoginAt: true,
          createdAt: true,
          githubAccount: { select: { username: true } },
          entitlement: { select: { tier: true, planCode: true, isPro: true, activeUntil: true } },
          _count: {
            select: {
              conversations: true,
              documents: true,
              repositories: true,
              resumeAnalyses: true,
              mockInterviewSessions: true,
              payments: true,
            },
          },
        },
      }),
    ]);

    return { users, total, page, limit };
  }

  static async getUserDetail(userId: string, includeMainSuperAdmin = true) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        username: true,
        email: true,
        emailVerified: true,
        passwordHash: true,
        avatarUrl: true,
        phone: true,
        developerRole: true,
        bio: true,
        location: true,
        yearsOfExperience: true,
        websiteUrl: true,
        portfolioUrl: true,
        githubUrl: true,
        linkedinUrl: true,
        skills: true,
        careerInterests: true,
        preferences: true,
        role: true,
        accountStatus: true,
        suspendedReason: true,
        mustChangePassword: true,
        lastLoginAt: true,
        createdAt: true,
        updatedAt: true,
        githubAccount: {
          select: {
            username: true,
            avatarUrl: true,
            createdAt: true,
          },
        },
        entitlement: true,
        subscriptions: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          include: {
            plan: {
              select: {
                code: true,
                name: true,
                billingPeriodDays: true,
                priceInrPaise: true,
              },
            },
          },
        },
        payments: {
          orderBy: { createdAt: 'desc' },
          take: 15,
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
            plan: {
              select: {
                code: true,
                name: true,
              },
            },
          },
        },
        refreshTokens: {
          where: { revokedAt: null, expiresAt: { gt: new Date() } },
          select: { id: true, createdAt: true, expiresAt: true },
        },
        securityEvents: {
          orderBy: { timestamp: 'desc' },
          take: 15,
          select: {
            id: true,
            type: true,
            success: true,
            ipAddress: true,
            device: true,
            browser: true,
            operatingSystem: true,
            location: true,
            timestamp: true,
          },
        },
        activityLogs: {
          orderBy: { createdAt: 'desc' },
          take: 15,
          select: {
            id: true,
            action: true,
            metadata: true,
            createdAt: true,
          },
        },
        repositories: {
          orderBy: { updatedAt: 'desc' },
          take: 10,
          select: {
            id: true,
            name: true,
            fullName: true,
            language: true,
            private: true,
            lastAnalyzedAt: true,
          },
        },
        documents: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            title: true,
            fileName: true,
            mimeType: true,
            size: true,
            status: true,
            chunkCount: true,
            createdAt: true,
          },
        },
        ingestionJobs: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            moduleType: true,
            status: true,
            progress: true,
            error: true,
            createdAt: true,
            completedAt: true,
          },
        },
        resumeAnalyses: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            fileName: true,
            fileSize: true,
            status: true,
            overallScore: true,
            atsScore: true,
            parsedProfile: true,
            createdAt: true,
            completedAt: true,
          },
        },
        mockInterviewSessions: {
          orderBy: { createdAt: 'desc' },
          take: 10,
          select: {
            id: true,
            title: true,
            role: true,
            experienceLevel: true,
            difficulty: true,
            interviewType: true,
            status: true,
            createdAt: true,
            endedAt: true,
            report: { select: { overallScore: true } },
          },
        },
        usageLogs: {
          orderBy: { createdAt: 'desc' },
          take: 15,
          select: {
            id: true,
            provider: true,
            model: true,
            requestType: true,
            totalTokens: true,
            latencyMs: true,
            status: true,
            createdAt: true,
          },
        },
        _count: {
          select: {
            conversations: true,
            documents: true,
            repositories: true,
            assessmentSessions: true,
            mockInterviewSessions: true,
            resumeAnalyses: true,
            usageLogs: true,
            payments: true,
          },
        },
      },
    });

    if (!user) return null;
    if (!includeMainSuperAdmin && isMainSuperAdminEmail(user.email)) {
      const err: any = new Error('Forbidden: Main Super Admin profile is protected.');
      err.status = 403;
      throw err;
    }

    const usageAgg = await prisma.usageLog.aggregate({
      where: { userId },
      _count: { id: true },
      _sum: { totalTokens: true, estimatedCost: true },
    });

    const prefs = (user.preferences as Record<string, unknown> | null) || null;
    const latestParsedProfile = (user.resumeAnalyses.find((r) => r.parsedProfile)?.parsedProfile as Record<string, unknown> | null) || null;

    const education =
      (prefs?.education as unknown) ||
      (latestParsedProfile?.education as unknown) ||
      null;
    const college =
      (typeof prefs?.college === 'string' && prefs.college) ||
      (typeof prefs?.university === 'string' && prefs.university) ||
      (typeof latestParsedProfile?.college === 'string' && latestParsedProfile.college) ||
      (typeof latestParsedProfile?.university === 'string' && latestParsedProfile.university) ||
      null;

    const selectedModel =
      (typeof prefs?.selectedModel === 'string' && prefs.selectedModel) ||
      (typeof prefs?.aiModel === 'string' && prefs.aiModel) ||
      (user.usageLogs[0] ? `${user.usageLogs[0].provider} / ${user.usageLogs[0].model}` : null);

    const authProviders: string[] = [];
    if (user.passwordHash) authProviders.push('Email & Password');
    if (user.githubAccount) authProviders.push('GitHub OAuth');
    if (authProviders.length === 0 && user.securityEvents.some((e) => e.success)) {
      authProviders.push('OAuth / External');
    }

    const { passwordHash: _ph, preferences: _prefs, ...safeUser } = user;

    return {
      ...safeUser,
      isGenuineAccount: isGenuineUserEmail(user.email),
      academicAndProfessional: {
        developerRole: user.developerRole || null,
        yearsOfExperience: user.yearsOfExperience || null,
        education,
        college,
        skills: Array.isArray(user.skills) ? user.skills : [],
        careerInterests: Array.isArray(user.careerInterests) ? user.careerInterests : [],
        bio: user.bio || null,
        websiteUrl: user.websiteUrl || null,
        portfolioUrl: user.portfolioUrl || null,
        githubUrl: user.githubUrl || null,
        linkedinUrl: user.linkedinUrl || null,
      },
      aiSummary: {
        selectedModel,
        totalRequests: usageAgg._count.id || 0,
        totalTokens: usageAgg._sum.totalTokens || 0,
        estimatedCostUsd: Number((usageAgg._sum.estimatedCost || 0).toFixed(4)),
      },
      securitySummary: {
        emailVerified: user.emailVerified,
        authProviders,
        accountStatus: user.accountStatus,
        activeSessionCount: user.refreshTokens.length,
        mustChangePassword: user.mustChangePassword,
      },
      payments: user.payments.map((p) => ({
        ...p,
        mode: (p.metadata as Record<string, unknown> | null)?.mode === 'live' ? 'live' : 'test',
        invoiceNumber: `CC-INV-${p.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`,
        metadata: undefined,
      })),
      resumeAnalyses: user.resumeAnalyses.map(({ parsedProfile: _pp, ...rest }) => rest),
    };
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
      disconnectUserSockets(targetUserId, 'account_suspended');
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

    const targetUser = await prisma.user.findUnique({ where: { id: targetUserId }, select: { name: true } });
    void NotificationService.notify({
      userId: targetUserId,
      eventId: `admin_status_${targetUserId}_${status}_${Date.now()}`,
      type: 'security',
      category: 'admin',
      title: status === 'suspended' ? 'Account Suspended' : 'Account Reactivated',
      content:
        status === 'suspended'
          ? `Your CortexCode account has been suspended.${reason ? ` Reason: ${reason}` : ''}`
          : 'Your CortexCode account has been reactivated by an administrator.',
      link: '/profile',
      critical: true,
      email: buildSecurityEventEmail({
        name: targetUser?.name || 'Developer',
        eventTitle: status === 'suspended' ? 'Account Suspended' : 'Account Reactivated',
        description:
          status === 'suspended'
            ? `Your CortexCode account was suspended.${reason ? ` Reason: ${reason}` : ''}`
            : 'Your CortexCode account has been reactivated.',
      }),
    }).catch(() => {});
  }

  static async revokeTargetUserSessions(actor: AdminAuthContext, targetUserId: string, ipAddress?: string) {
    await assertNotTargetingMainSuperAdmin(targetUserId);
    await revokeUserSessions(targetUserId);
    disconnectUserSockets(targetUserId, 'admin_revoked_sessions');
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

  static async getLivePresenceAndSessions(includeMainSuperAdmin = true) {
    const now = Date.now();
    const onlineCutoff = new Date(now - 2 * 60 * 1000); // Online: heartbeat within 2 minutes
    const idleCutoff = new Date(now - 10 * 60 * 1000); // Idle: 2–10 minutes; >10 minutes -> offline
    const baseGenuine = buildGenuineUserWhere();
    const genuineWhere: Prisma.UserWhereInput = includeMainSuperAdmin
      ? baseGenuine
      : { AND: [baseGenuine, { NOT: { email: { equals: MAIN_SUPER_ADMIN_EMAIL, mode: 'insensitive' } } }] };

    // Expire stale non-offline presence records in background (status is already computed from lastHeartbeatAt below)
    void prisma.userPresence
      .updateMany({
        where: {
          status: { not: 'offline' },
          lastHeartbeatAt: { lt: idleCutoff },
        },
        data: { status: 'offline' },
      })
      .catch(() => {});

    const [totalRegistered, allPresence, activeSessions] = await Promise.all([
      prisma.user.count({ where: genuineWhere }),
      prisma.userPresence.findMany({
        where: { user: genuineWhere },
        orderBy: { lastHeartbeatAt: 'desc' },
        take: 100,
        include: {
          user: { select: { id: true, name: true, email: true, role: true, accountStatus: true } },
        },
      }),
      prisma.refreshToken.findMany({
        where: { revokedAt: null, expiresAt: { gt: new Date() }, user: genuineWhere },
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

    const onlineUsers: Array<Record<string, unknown>> = [];
    const idleUsers: Array<Record<string, unknown>> = [];
    const recentOfflineUsers: Array<Record<string, unknown>> = [];

    for (const row of allPresence) {
      const hbTime = row.lastHeartbeatAt.getTime();
      const activeTabs = getActiveSocketCountForUser(row.userId);
      const enriched = {
        ...row,
        activeTabs,
        effectiveStatus:
          row.status === 'offline' || hbTime < idleCutoff.getTime()
            ? 'offline'
            : row.status === 'idle' || hbTime < onlineCutoff.getTime()
              ? 'idle'
              : 'online',
      };

      if (enriched.effectiveStatus === 'online') {
        onlineUsers.push(enriched);
      } else if (enriched.effectiveStatus === 'idle') {
        idleUsers.push(enriched);
      } else if (recentOfflineUsers.length < 25) {
        recentOfflineUsers.push(enriched);
      }
    }

    return {
      summary: {
        totalRegistered,
        onlineCount: onlineUsers.length,
        idleCount: idleUsers.length,
        offlineCount: Math.max(0, totalRegistered - onlineUsers.length - idleUsers.length),
        activeSessionsCount: activeSessions.length,
      },
      onlineUsers,
      idleUsers,
      recentOfflineUsers,
      activeSessions,
    };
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

    const genuineWhere = buildGenuineUserWhere();
    const paymentWhere: Record<string, unknown> = { user: genuineWhere, ...createdAtFilter };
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
          where: { user: genuineWhere },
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
          where: { status: 'captured', user: genuineWhere, ...createdAtFilter },
          select: { amount: true, metadata: true },
        }),
        prisma.payment.count({ where: { status: 'failed', user: genuineWhere, ...createdAtFilter } }),
        prisma.payment.count({ where: { status: 'refunded', user: genuineWhere, ...createdAtFilter } }),
        prisma.userEntitlement.count({ where: { isPro: true, planCode: 'pro_monthly', user: genuineWhere } }),
        prisma.userEntitlement.count({ where: { isPro: true, planCode: 'pro_yearly', user: genuineWhere } }),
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

  static async getPlatformMonitoring(params?: { range?: OverviewDateRange; from?: string; to?: string }) {
    const range = params?.range || 'all';
    const bounds = resolveDateBounds(range, params?.from, params?.to);
    const createdAtFilter = bounds.gte || bounds.lte ? { createdAt: bounds } : {};

    const [dbOk, redisDetail, queueMetrics, aiWorkerDetail, providerEvents, failedAuthEvents, ingestionCounts, recentIngestionJobs, usageRows] =
      await Promise.all([
        prisma.$queryRaw`SELECT 1`.then(() => true).catch(() => false),
        checkRedisHealthDetailed(),
        getRedisQueueMetrics(),
        AIClient.healthDetailed(),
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
        prisma.usageLog.findMany({
          where: createdAtFilter,
          select: {
            provider: true,
            model: true,
            requestType: true,
            status: true,
            inputTokens: true,
            outputTokens: true,
            totalTokens: true,
            latencyMs: true,
            estimatedCost: true,
            metadata: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'asc' },
          take: 20000,
        }),
      ]);

    let totalRequests = 0;
    let successfulRequests = 0;
    let failedRequests = 0;
    let cancelledRequests = 0;
    let rateLimitedRequests = 0;
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let totalTokens = 0;
    let totalLatency = 0;
    let totalEstimatedCost = 0;

    const modelMap = new Map<
      string,
      {
        provider: string;
        model: string;
        requests: number;
        successful: number;
        errors: number;
        cancelled: number;
        rateLimited: number;
        inputTokens: number;
        outputTokens: number;
        tokens: number;
        latencyTotal: number;
        estimatedCost: number;
      }
    >();

    const providerMap = new Map<
      string,
      {
        provider: string;
        requests: number;
        successful: number;
        failed: number;
        cancelled: number;
        rateLimited: number;
        tokens: number;
        latencyTotal: number;
        estimatedCost: number;
      }
    >();

    const featureMap = new Map<
      string,
      {
        mode: string;
        feature: string;
        requests: number;
        successful: number;
        failed: number;
        tokens: number;
        latencyTotal: number;
      }
    >();

    const trendMap = new Map<
      string,
      { label: string; requests: number; successful: number; failed: number; tokens: number }
    >();

    const useMonthlyTrend = range === 'all';

    for (const row of usageRows) {
      totalRequests += 1;
      const isSuccess = row.status === 'success';
      const isCancelled = row.status === 'cancelled';
      const isRateLimited = row.status === 'rate_limited';
      const isFailed = !isSuccess && !isCancelled;

      if (isSuccess) successfulRequests += 1;
      else if (isCancelled) cancelledRequests += 1;
      else if (isRateLimited) {
        rateLimitedRequests += 1;
        failedRequests += 1;
      } else {
        failedRequests += 1;
      }

      const inTok = row.inputTokens || 0;
      const outTok = row.outputTokens || 0;
      const totTok = row.totalTokens || 0;
      const lat = row.latencyMs || 0;
      const cost = row.estimatedCost || 0;

      totalInputTokens += inTok;
      totalOutputTokens += outTok;
      totalTokens += totTok;
      totalLatency += lat;
      totalEstimatedCost += cost;

      // Model bucket
      const mKey = `${row.provider}::${row.model}`;
      const mCur = modelMap.get(mKey) || {
        provider: row.provider,
        model: row.model,
        requests: 0,
        successful: 0,
        errors: 0,
        cancelled: 0,
        rateLimited: 0,
        inputTokens: 0,
        outputTokens: 0,
        tokens: 0,
        latencyTotal: 0,
        estimatedCost: 0,
      };
      mCur.requests += 1;
      if (isSuccess) mCur.successful += 1;
      else if (isCancelled) mCur.cancelled += 1;
      else {
        mCur.errors += 1;
        if (isRateLimited) mCur.rateLimited += 1;
      }
      mCur.inputTokens += inTok;
      mCur.outputTokens += outTok;
      mCur.tokens += totTok;
      mCur.latencyTotal += lat;
      mCur.estimatedCost += cost;
      modelMap.set(mKey, mCur);

      // Provider bucket
      const pCur = providerMap.get(row.provider) || {
        provider: row.provider,
        requests: 0,
        successful: 0,
        failed: 0,
        cancelled: 0,
        rateLimited: 0,
        tokens: 0,
        latencyTotal: 0,
        estimatedCost: 0,
      };
      pCur.requests += 1;
      if (isSuccess) pCur.successful += 1;
      else if (isCancelled) pCur.cancelled += 1;
      else {
        pCur.failed += 1;
        if (isRateLimited) pCur.rateLimited += 1;
      }
      pCur.tokens += totTok;
      pCur.latencyTotal += lat;
      pCur.estimatedCost += cost;
      providerMap.set(row.provider, pCur);

      // Feature & Mode bucket
      const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as Record<string, unknown>;
      const featureName =
        typeof meta.feature === 'string' && meta.feature.trim()
          ? meta.feature.trim()
          : row.requestType || 'chat';
      const modeName = row.requestType || 'chat';
      const fKey = `${featureName}::${modeName}`;
      const fCur = featureMap.get(fKey) || {
        mode: modeName,
        feature: featureName,
        requests: 0,
        successful: 0,
        failed: 0,
        tokens: 0,
        latencyTotal: 0,
      };
      fCur.requests += 1;
      if (isSuccess) fCur.successful += 1;
      else if (isFailed) fCur.failed += 1;
      fCur.tokens += totTok;
      fCur.latencyTotal += lat;
      featureMap.set(fKey, fCur);

      // Trend bucket (YYYY-MM for all-time, YYYY-MM-DD for bounded ranges)
      const iso = row.createdAt.toISOString();
      const bucketKey = useMonthlyTrend ? iso.slice(0, 7) : iso.slice(0, 10);
      const tCur = trendMap.get(bucketKey) || {
        label: bucketKey,
        requests: 0,
        successful: 0,
        failed: 0,
        tokens: 0,
      };
      tCur.requests += 1;
      if (isSuccess) tCur.successful += 1;
      else if (isFailed) tCur.failed += 1;
      tCur.tokens += totTok;
      trendMap.set(bucketKey, tCur);
    }

    reportInfraHealthState({
      redisHealthy: redisDetail.healthy,
      redisError: redisDetail.error,
      aiWorkerHealthy: aiWorkerDetail.healthy,
      aiWorkerError: aiWorkerDetail.error,
    });

    return {
      range,
      health: {
        database: dbOk ? 'healthy' : 'unhealthy',
        redis: redisDetail.healthy ? 'healthy' : 'unhealthy',
        aiService: aiWorkerDetail.healthy ? 'healthy' : 'unreachable',
        providersConfigured: AIGateway.getConfiguredProviders(),
        redisDetails: {
          ...redisDetail,
          ...queueMetrics,
        },
        aiWorkerDetails: aiWorkerDetail,
      },
      aiAnalytics: {
        summary: {
          totalRequests,
          successfulRequests,
          failedRequests,
          cancelledRequests,
          rateLimitedRequests,
          successRate: totalRequests > 0 ? Math.round((successfulRequests / totalRequests) * 1000) / 10 : 0,
          totalInputTokens,
          totalOutputTokens,
          totalTokens,
          avgLatencyMs: totalRequests > 0 ? Math.round(totalLatency / totalRequests) : 0,
          totalEstimatedCost: Math.round(totalEstimatedCost * 10000) / 10000,
        },
        byProvider: Array.from(providerMap.values())
          .map((p) => ({
            provider: p.provider,
            requests: p.requests,
            successful: p.successful,
            failed: p.failed,
            cancelled: p.cancelled,
            rateLimited: p.rateLimited,
            tokens: p.tokens,
            avgLatencyMs: p.requests > 0 ? Math.round(p.latencyTotal / p.requests) : 0,
            estimatedCost: Math.round(p.estimatedCost * 10000) / 10000,
          }))
          .sort((a, b) => b.requests - a.requests),
        byFeatureAndMode: Array.from(featureMap.values())
          .map((f) => ({
            mode: f.mode,
            feature: f.feature,
            requests: f.requests,
            successful: f.successful,
            failed: f.failed,
            tokens: f.tokens,
            avgLatencyMs: f.requests > 0 ? Math.round(f.latencyTotal / f.requests) : 0,
          }))
          .sort((a, b) => b.requests - a.requests),
        dailyTrend: Array.from(trendMap.values()).slice(-30),
      },
      aiModelStats: Array.from(modelMap.values())
        .map((m) => ({
          provider: m.provider,
          model: m.model,
          requests: m.requests,
          successful: m.successful,
          errors: m.errors,
          cancelled: m.cancelled,
          rateLimited: m.rateLimited,
          inputTokens: m.inputTokens,
          outputTokens: m.outputTokens,
          tokens: m.tokens,
          avgLatencyMs: m.requests > 0 ? Math.round(m.latencyTotal / m.requests) : 0,
          estimatedCost: Math.round(m.estimatedCost * 10000) / 10000,
        }))
        .sort((a, b) => b.requests - a.requests),
      providerEvents,
      failedAuthEvents,
      ingestionCounts,
      recentIngestionJobs,
    };
  }

  static async listAuditLogs(page = 1, limit = 30, action?: string, includeMainSuperAdmin = true) {
    const safeLimit = Math.min(100, Math.max(1, limit));
    const skip = (Math.max(1, page) - 1) * safeLimit;
    const where: Prisma.AdminAuditLogWhereInput = {
      ...(action && action.trim() ? { action: { contains: action.trim(), mode: 'insensitive' as const } } : {}),
      ...(!includeMainSuperAdmin
        ? {
            NOT: {
              OR: [
                { actorLevel: 'MAIN_SUPER_ADMIN' },
                { actorEmail: { equals: MAIN_SUPER_ADMIN_EMAIL, mode: 'insensitive' as const } },
              ],
            },
          }
        : {}),
    };
    const [total, logs] = await Promise.all([
      prisma.adminAuditLog.count({ where }),
      prisma.adminAuditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: safeLimit,
        select: {
          id: true,
          actorId: true,
          actorEmail: true,
          actorLevel: true,
          action: true,
          targetType: true,
          targetId: true,
          outcome: true,
          ipAddress: true,
          metadata: true,
          createdAt: true,
        },
      }),
    ]);
    return { logs, total, page, limit: safeLimit };
  }

  static async getPaymentReceiptPdf(paymentId: string) {
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        user: { select: { name: true, email: true } },
        plan: { select: { code: true, name: true, billingPeriodDays: true } },
      },
    });
    if (!payment || payment.status !== 'captured') {
      return null;
    }
    const invoiceNumber = `CC-INV-${payment.id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const billingPeriod =
      payment.plan?.code === 'pro_yearly' || (payment.plan?.billingPeriodDays || 0) >= 365
        ? 'Yearly (365 days)'
        : 'Monthly (30 days)';
    const amountInrFormatted = `INR ${(payment.amount / 100).toLocaleString('en-IN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
    const pdfBuffer = buildPaymentReceiptPdf({
      invoiceNumber,
      customerName: payment.user?.name || 'CortexCode Customer',
      customerEmail: payment.user?.email || '',
      planName: payment.plan?.name || 'CortexCode Pro',
      billingPeriod,
      amountInrFormatted,
      currency: payment.currency || 'INR',
      paymentDate: new Date(payment.capturedAt || payment.createdAt).toLocaleDateString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }),
      status: payment.status,
      razorpayOrderId: payment.razorpayOrderId,
      razorpayPaymentId: payment.razorpayPaymentId || 'Pending',
      method: (payment.method || 'Razorpay').toUpperCase(),
    });
    return { invoiceNumber, pdfBuffer };
  }

  static async recordHeartbeat(
    userId: string,
    currentPath?: string,
    deviceInfo?: string,
    requestedStatus?: string
  ) {
    const normalizedStatus: 'online' | 'idle' | 'offline' =
      requestedStatus === 'offline'
        ? 'offline'
        : requestedStatus === 'idle'
          ? 'idle'
          : 'online';

    // Multi-tab protection: if another socket tab is still active, do not mark offline unless explicitly logging out
    const activeTabs = getActiveSocketCountForUser(userId);
    const finalStatus =
      normalizedStatus === 'idle' && activeTabs > 1 ? 'online' : normalizedStatus;

    const prev = await prisma.userPresence.findUnique({
      where: { userId },
      select: { status: true, lastHeartbeatAt: true },
    });

    const now = new Date();
    const safePath = currentPath ? currentPath.slice(0, 200) : null;
    const safeDevice = deviceInfo ? deviceInfo.slice(0, 240) : null;

    await prisma.userPresence.upsert({
      where: { userId },
      update: {
        status: finalStatus,
        lastHeartbeatAt: now,
        ...(safePath !== null ? { currentPath: safePath } : {}),
        ...(safeDevice !== null ? { deviceInfo: safeDevice } : {}),
      },
      create: {
        userId,
        status: finalStatus,
        lastHeartbeatAt: now,
        currentPath: safePath,
        deviceInfo: safeDevice,
      },
    });

    const wasStale = !prev || now.getTime() - prev.lastHeartbeatAt.getTime() > 2 * 60 * 1000;
    if (!prev || prev.status !== finalStatus || wasStale) {
      emitRealtimeEvent({
        eventId: `presence_${finalStatus}_${userId}_${Math.floor(now.getTime() / 5000)}`,
        type: 'activity',
        userId,
        title:
          finalStatus === 'online'
            ? 'User Active'
            : finalStatus === 'idle'
              ? 'User Idle'
              : 'User Signed Out',
        summary: `Presence changed to ${finalStatus}${safePath ? ` on ${safePath}` : ''}`,
        data: { presenceStatus: finalStatus, currentPath: safePath },
      });
    }

    return {
      status: finalStatus,
      activeTabs,
      serverTime: now.toISOString(),
    };
  }

  static async getChatFeedback(params: {
    feedback?: string;
    contentType?: string;
    search?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(1, Number(params.page || 1));
    const limit = Math.min(100, Math.max(1, Number(params.limit || 25)));
    const skip = (page - 1) * limit;

    const feedbackFilter =
      params.feedback === 'like' || params.feedback === 'dislike'
        ? params.feedback
        : { in: ['like', 'dislike'] };

    const where: any = {
      role: 'assistant',
      feedback: feedbackFilter,
    };

    if (params.contentType && params.contentType !== 'all') {
      where.feedbackContentType = params.contentType;
    }

    const q = (params.search || '').trim();
    if (q) {
      where.OR = [
        { content: { contains: q, mode: 'insensitive' } },
        { feedbackContentType: { contains: q, mode: 'insensitive' } },
        { conversation: { title: { contains: q, mode: 'insensitive' } } },
        { conversation: { user: { email: { contains: q, mode: 'insensitive' } } } },
        { conversation: { user: { name: { contains: q, mode: 'insensitive' } } } },
      ];
    }

    let total = 0;
    let rows: Array<{
      id: string;
      conversationId: string;
      content: string;
      mode: string;
      provider: string | null;
      model: string | null;
      attachments: unknown;
      sources: unknown;
      feedback: string | null;
      feedbackContentType?: string | null;
      feedbackUpdatedAt?: Date | null;
      createdAt: Date;
      conversation: {
        id: string;
        title: string;
        moduleType: string;
        user: { id: string; name: string; email: string };
      };
    }> = [];
    let allRated: Array<{
      feedback: string | null;
      feedbackContentType?: string | null;
      mode: string;
      content: string;
      attachments: unknown;
      sources: unknown;
      conversation: { moduleType: string };
    }> = [];

    try {
      [total, rows, allRated] = await Promise.all([
        prisma.message.count({ where }),
        prisma.message.findMany({
          where,
          orderBy: [{ feedbackUpdatedAt: 'desc' }, { createdAt: 'desc' }],
          skip,
          take: limit,
          select: {
            id: true,
            conversationId: true,
            content: true,
            mode: true,
            provider: true,
            model: true,
            attachments: true,
            sources: true,
            feedback: true,
            feedbackContentType: true,
            feedbackUpdatedAt: true,
            createdAt: true,
            conversation: {
              select: {
                id: true,
                title: true,
                moduleType: true,
                user: {
                  select: {
                    id: true,
                    name: true,
                    email: true,
                  },
                },
              },
            },
          },
        }),
        prisma.message.findMany({
          where: { role: 'assistant', feedback: { in: ['like', 'dislike'] } },
          select: {
            feedback: true,
            feedbackContentType: true,
            mode: true,
            content: true,
            attachments: true,
            sources: true,
            conversation: { select: { moduleType: true } },
          },
        }),
      ]);
    } catch (err: any) {
      if (err?.code !== 'P2022') throw err;
      const legacyWhere: any = {
        role: 'assistant',
        feedback: feedbackFilter,
      };
      if (q) {
        legacyWhere.OR = [
          { content: { contains: q, mode: 'insensitive' } },
          { conversation: { title: { contains: q, mode: 'insensitive' } } },
          { conversation: { user: { email: { contains: q, mode: 'insensitive' } } } },
          { conversation: { user: { name: { contains: q, mode: 'insensitive' } } } },
        ];
      }
      [total, rows, allRated] = await Promise.all([
        prisma.message.count({ where: legacyWhere }),
        prisma.message.findMany({
          where: legacyWhere,
          orderBy: [{ createdAt: 'desc' }],
          skip,
          take: limit,
          select: {
            id: true,
            conversationId: true,
            content: true,
            mode: true,
            provider: true,
            model: true,
            attachments: true,
            sources: true,
            feedback: true,
            createdAt: true,
            conversation: {
              select: {
                id: true,
                title: true,
                moduleType: true,
                user: {
                  select: {
                    id: true,
                    name: true,
                    email: true,
                  },
                },
              },
            },
          },
        }),
        prisma.message.findMany({
          where: { role: 'assistant', feedback: { in: ['like', 'dislike'] } },
          select: {
            feedback: true,
            mode: true,
            content: true,
            attachments: true,
            sources: true,
            conversation: { select: { moduleType: true } },
          },
        }),
      ]);
    }

    let likes = 0;
    let dislikes = 0;
    const byTypeMap = new Map<string, { contentType: string; total: number; likes: number; dislikes: number }>();

    for (const r of allRated) {
      const ct =
        r.feedbackContentType ||
        classifyMessageContentType({
          mode: r.mode,
          moduleType: r.conversation?.moduleType,
          content: r.content,
          attachments: r.attachments,
          sources: r.sources,
        });
      const entry = byTypeMap.get(ct) || { contentType: ct, total: 0, likes: 0, dislikes: 0 };
      entry.total += 1;
      if (r.feedback === 'like') {
        likes += 1;
        entry.likes += 1;
      } else if (r.feedback === 'dislike') {
        dislikes += 1;
        entry.dislikes += 1;
      }
      byTypeMap.set(ct, entry);
    }

    const totalRated = likes + dislikes;
    const items = rows.map((r) => {
      const resolvedType =
        r.feedbackContentType ||
        classifyMessageContentType({
          mode: r.mode,
          moduleType: r.conversation?.moduleType,
          content: r.content,
          attachments: r.attachments,
          sources: r.sources,
        });
      return {
        id: r.id,
        conversationId: r.conversationId,
        conversationTitle: r.conversation?.title || 'Untitled Conversation',
        moduleType: r.conversation?.moduleType || 'workspace',
        feedback: r.feedback as 'like' | 'dislike',
        contentType: resolvedType,
        mode: r.mode || 'chat',
        provider: r.provider,
        model: r.model,
        contentPreview: r.content.slice(0, 280),
        user: r.conversation?.user || { id: '', name: 'Unknown User', email: '' },
        feedbackUpdatedAt: (r.feedbackUpdatedAt || r.createdAt).toISOString(),
        createdAt: r.createdAt.toISOString(),
      };
    });

    return {
      summary: {
        total: totalRated,
        likes,
        dislikes,
        satisfactionRate: totalRated > 0 ? Math.round((likes / totalRated) * 1000) / 10 : 0,
        byContentType: Array.from(byTypeMap.values()).sort((a, b) => b.total - a.total),
      },
      items,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }
}

registerRealtimeCacheInvalidator(() => {
  AdminDashboardService.invalidateOverviewCache();
});
