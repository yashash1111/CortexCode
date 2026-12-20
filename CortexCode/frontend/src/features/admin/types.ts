export type AdminTab =
  | 'overview'
  | 'users'
  | 'sessions'
  | 'billing'
  | 'monitoring'
  | 'feedback'
  | 'support'
  | 'admins'
  | 'audit'
  | 'settings';

export type DateRangeKey = 'all' | 'today' | 'yesterday' | '7d' | '30d' | 'custom';

export interface ChatFeedbackContentTypeRow {
  contentType: string;
  total: number;
  likes: number;
  dislikes: number;
}

export interface ChatFeedbackItem {
  id: string;
  conversationId: string;
  conversationTitle: string;
  moduleType: string;
  feedback: 'like' | 'dislike';
  contentType: string;
  mode: string;
  provider: string | null;
  model: string | null;
  contentPreview: string;
  user: {
    id: string;
    name: string;
    email: string;
  };
  feedbackUpdatedAt: string;
  createdAt: string;
}

export interface ChatFeedbackPayload {
  summary: {
    total: number;
    likes: number;
    dislikes: number;
    satisfactionRate: number;
    byContentType: ChatFeedbackContentTypeRow[];
  };
  items: ChatFeedbackItem[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface AdminMe {
  userId: string;
  email: string;
  name: string;
  level: 'MAIN_SUPER_ADMIN' | 'SECONDARY_ADMIN';
  isMainSuperAdmin: boolean;
  isLocked?: boolean;
  lockedAt?: string | null;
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
  dateWindow?: {
    range: DateRangeKey;
    startIso: string;
    endIso: string;
    granularity: 'hourly' | 'daily' | 'weekly' | 'monthly';
    timezone: string;
  };
  users: {
    total: number;
    active: number;
    suspended: number;
    onlineNow: number;
    newRegistrationsInRange?: number;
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
    newInRange?: number;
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
    mockInterviewsCompleted?: number;
    resumeAnalyses: number;
    resumeAnalysesCompleted?: number;
  };
  lifetimeActivity?: {
    documentsUploaded: number;
    repositoriesConnected: number;
    assessmentsCompleted: number;
    mockInterviewsCompleted: number;
    resumeAnalysesCompleted: number;
  };
  charts: TimeSeriesBucket[];
  aiBreakdown: AiModelBreakdownRow[];
  recentActivity: RecentActivityItem[];
  health: {
    database: string;
    redis: string;
    aiService: string;
    providersConfigured: Record<string, boolean>;
    redisDetails?: {
      healthy: boolean;
      latencyMs: number | null;
      status: string;
      workersActive: number;
      lastJobCompletedAt: string | null;
      error?: string;
      totals: {
        waiting: number;
        active: number;
        completed: number;
        failed: number;
        delayed: number;
      };
      queues: Array<{
        name: string;
        waiting: number;
        active: number;
        completed: number;
        failed: number;
        delayed: number;
        paused: number;
      }>;
    };
    aiWorkerDetails?: {
      healthy: boolean;
      reachable: boolean;
      authenticated: boolean;
      latencyMs: number | null;
      version: string | null;
      providers: Record<string, boolean>;
      lastSuccessAt: string | null;
      error?: string;
    };
  };
}

export interface AdminUserRow {
  id: string;
  name: string;
  username?: string | null;
  email: string;
  emailVerified: boolean;
  avatarUrl?: string | null;
  phone?: string | null;
  developerRole?: string | null;
  location?: string | null;
  role: string;
  accountStatus: string;
  lastLoginAt?: string | null;
  createdAt: string;
  githubAccount?: { username: string } | null;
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
    payments?: number;
  };
}

export interface AdminUserDetail {
  id: string;
  name: string;
  username?: string | null;
  email: string;
  emailVerified: boolean;
  avatarUrl?: string | null;
  phone?: string | null;
  location?: string | null;
  role: string;
  accountStatus: string;
  suspendedReason?: string | null;
  mustChangePassword: boolean;
  lastLoginAt?: string | null;
  createdAt: string;
  updatedAt: string;
  isGenuineAccount: boolean;
  academicAndProfessional: {
    developerRole: string | null;
    yearsOfExperience: string | null;
    education: unknown;
    college: string | null;
    skills: string[];
    careerInterests: string[];
    bio: string | null;
    websiteUrl: string | null;
    portfolioUrl: string | null;
    githubUrl: string | null;
    linkedinUrl: string | null;
  };
  aiSummary: {
    selectedModel: string | null;
    totalRequests: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
  securitySummary: {
    emailVerified: boolean;
    authProviders: string[];
    accountStatus: string;
    activeSessionCount: number;
    mustChangePassword: boolean;
  };
  githubAccount?: {
    username: string;
    avatarUrl?: string | null;
    createdAt: string;
  } | null;
  entitlement?: {
    tier: string;
    planCode?: string | null;
    isPro: boolean;
    activeUntil?: string | null;
  } | null;
  subscriptions: Array<{
    id: string;
    status: string;
    currentPeriodStart?: string | null;
    currentPeriodEnd?: string | null;
    createdAt: string;
    plan?: {
      code: string;
      name: string;
      billingPeriodDays?: number;
      priceInrPaise: number;
    } | null;
  }>;
  payments: Array<{
    id: string;
    razorpayOrderId: string;
    razorpayPaymentId?: string | null;
    amount: number;
    currency: string;
    method?: string | null;
    status: string;
    failureReason?: string | null;
    mode: 'live' | 'test';
    invoiceNumber: string;
    capturedAt?: string | null;
    createdAt: string;
    plan?: { code: string; name: string } | null;
  }>;
  refreshTokens: Array<{
    id: string;
    createdAt: string;
    expiresAt: string;
  }>;
  securityEvents: Array<{
    id: string;
    type: string;
    success: boolean;
    ipAddress?: string | null;
    device?: string | null;
    browser?: string | null;
    operatingSystem?: string | null;
    location?: string | null;
    timestamp: string;
  }>;
  activityLogs: Array<{
    id: string;
    action: string;
    metadata?: unknown;
    createdAt: string;
  }>;
  repositories: Array<{
    id: string;
    name: string;
    fullName: string;
    language?: string | null;
    private: boolean;
    lastAnalyzedAt?: string | null;
  }>;
  documents: Array<{
    id: string;
    title: string;
    fileName: string;
    mimeType: string;
    size: number;
    status: string;
    chunkCount: number;
    createdAt: string;
  }>;
  ingestionJobs: Array<{
    id: string;
    moduleType: string;
    status: string;
    progress: number;
    error?: string | null;
    createdAt: string;
    completedAt?: string | null;
  }>;
  resumeAnalyses: Array<{
    id: string;
    fileName: string;
    fileSize: number;
    status: string;
    overallScore?: number | null;
    atsScore?: number | null;
    createdAt: string;
    completedAt?: string | null;
  }>;
  mockInterviewSessions: Array<{
    id: string;
    title?: string | null;
    role: string;
    experienceLevel: string;
    difficulty: string;
    interviewType: string;
    status: string;
    createdAt: string;
    endedAt?: string | null;
    report?: { overallScore: number } | null;
  }>;
  usageLogs: Array<{
    id: string;
    provider: string;
    model: string;
    requestType: string;
    totalTokens: number;
    latencyMs: number;
    status: string;
    createdAt: string;
  }>;
  _count: {
    conversations: number;
    documents: number;
    repositories: number;
    assessmentSessions: number;
    mockInterviewSessions: number;
    resumeAnalyses: number;
    usageLogs: number;
    payments: number;
  };
}

export interface MonitoringAiAnalytics {
  summary: {
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    cancelledRequests: number;
    rateLimitedRequests: number;
    successRate: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalTokens: number;
    avgLatencyMs: number;
    totalEstimatedCost: number;
  };
  byProvider: Array<{
    provider: string;
    requests: number;
    successful: number;
    failed: number;
    cancelled: number;
    rateLimited: number;
    tokens: number;
    avgLatencyMs: number;
    estimatedCost: number;
  }>;
  byFeatureAndMode: Array<{
    mode: string;
    feature: string;
    requests: number;
    successful: number;
    failed: number;
    tokens: number;
    avgLatencyMs: number;
  }>;
  dailyTrend: Array<{
    label: string;
    requests: number;
    successful: number;
    failed: number;
    tokens: number;
  }>;
}

export interface MonitoringData {
  range?: string;
  health: {
    database: string;
    redis: string;
    aiService: string;
    providersConfigured: Record<string, boolean>;
    redisDetails?: {
      healthy: boolean;
      latencyMs: number | null;
      status: string;
      workersActive: number;
      lastJobCompletedAt: string | null;
      error?: string;
      totals: {
        waiting: number;
        active: number;
        completed: number;
        failed: number;
        delayed: number;
      };
      queues: Array<{
        name: string;
        waiting: number;
        active: number;
        completed: number;
        failed: number;
        delayed: number;
        paused: number;
      }>;
    };
    aiWorkerDetails?: {
      healthy: boolean;
      reachable: boolean;
      authenticated: boolean;
      latencyMs: number | null;
      version: string | null;
      providers: Record<string, boolean>;
      lastSuccessAt: string | null;
      error?: string;
    };
  };
  aiAnalytics?: MonitoringAiAnalytics;
  aiModelStats: Array<
    AiModelBreakdownRow & {
      successful?: number;
      cancelled?: number;
      rateLimited?: number;
      inputTokens?: number;
      outputTokens?: number;
      estimatedCost?: number;
    }
  >;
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
