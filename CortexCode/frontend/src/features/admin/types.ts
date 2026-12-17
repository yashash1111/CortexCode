export type AdminTab =
  | 'overview'
  | 'users'
  | 'sessions'
  | 'billing'
  | 'monitoring'
  | 'admins'
  | 'audit'
  | 'settings';

export type DateRangeKey = 'all' | 'today' | 'yesterday' | '7d' | '30d' | 'custom';

export interface AdminMe {
  userId: string;
  email: string;
  name: string;
  level: 'MAIN_SUPER_ADMIN' | 'SECONDARY_ADMIN';
  isMainSuperAdmin: boolean;
  permissions: string[];
  availablePermissions: string[];
}

export interface TimeSeriesBucket {
  key: string;
  label: string;
  signups: number;
  revenuePaise: number;
  liveRevenuePaise: number;
  testRevenuePaise: number;
  aiRequests: number;
  aiErrors: number;
}

export interface AiModelBreakdownRow {
  provider: string;
  model: string;
  requests: number;
  errors: number;
  tokens: number;
  avgLatencyMs: number;
}

export interface RecentActivityItem {
  id: string;
  category: 'payment' | 'security' | 'admin';
  title: string;
  actor: string;
  status: string;
  meta: string;
  timestamp: string;
}

export interface OverviewMetrics {
  range: DateRangeKey;
  users: {
    total: number;
    active: number;
    suspended: number;
    onlineNow: number;
    registrationsToday: number;
    registrationsWeek: number;
    registrationsMonth: number;
    freeUsers: number;
    proUsers: number;
    proMonthlyUsers: number;
    proYearlyUsers: number;
  };
  subscriptions: {
    active: number;
    expired: number;
    cancelled: number;
  };
  payments: {
    totalTransactions: number;
    verifiedCapturedCount: number;
    failedCount: number;
    refundedCount: number;
    totalRevenueInrPaise: number;
    liveRevenueInrPaise: number;
    testRevenueInrPaise: number;
  };
  activity: {
    aiRequests: number;
    aiErrors: number;
    aiTokens: number;
    avgLatencyMs: number;
    documentsUploaded: number;
    repositoriesConnected: number;
    assessmentsCompleted: number;
    mockInterviews: number;
    resumeAnalyses: number;
  };
  charts: TimeSeriesBucket[];
  aiBreakdown: AiModelBreakdownRow[];
  recentActivity: RecentActivityItem[];
  health: {
    database: string;
    redis: string;
    aiService: string;
    providersConfigured: Record<string, boolean>;
  };
}

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
  role: string;
  accountStatus: string;
  lastLoginAt?: string | null;
  createdAt: string;
  entitlement?: {
    tier: string;
    planCode?: string | null;
    isPro: boolean;
    activeUntil?: string | null;
  } | null;
  _count: {
    conversations: number;
    documents: number;
    repositories: number;
    resumeAnalyses: number;
    mockInterviewSessions: number;
  };
}

export interface MonitoringData {
  health: {
    database: string;
    redis: string;
    aiService: string;
    providersConfigured: Record<string, boolean>;
  };
  aiModelStats: AiModelBreakdownRow[];
  providerEvents: Array<{
    id: string;
    provider: string;
    model?: string | null;
    status: string;
    latencyMs?: number | null;
    statusCode?: number | null;
    errorMessage?: string | null;
    createdAt: string;
  }>;
  failedAuthEvents: Array<{
    id: string;
    type: string;
    ipAddress?: string | null;
    timestamp: string;
    user?: { email?: string | null } | null;
  }>;
  ingestionCounts: Array<{ status: string; _count: { id: number } }>;
  recentIngestionJobs: Array<{
    id: string;
    moduleType: string;
    status: string;
    progress: number;
    error?: string | null;
    createdAt: string;
    completedAt?: string | null;
  }>;
}
