'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShieldAlert, AlertCircle, Loader2, CheckCircle2 } from 'lucide-react';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { useAuth } from '@/providers/AuthProvider';
import { useToast } from '@/providers/ToastProvider';
import { apiClient } from '@/lib/apiClient';
import { classifyAdminError, isRequestCanceled, type AdminApiError } from '@/lib/adminError';
import {
  getRealtimeSocket,
  isDuplicateRealtimeEvent,
  reconnectRealtimeSocket,
  subscribeRealtimeStatus,
  type RealtimeAdminEvent,
  type RealtimeStatusSnapshot,
} from '@/lib/socketClient';
import { AdminShell } from '@/features/admin/AdminShell';
import { AdminErrorBanner } from '@/features/admin/AdminErrorBanner';
import { OverviewSection } from '@/features/admin/OverviewSection';
import type {
  AdminNotificationMetrics,
  LiveSessionsSection as LiveSessionsSectionType,
} from '@/features/admin/MonitoringAndAiSection';
import type { AdminsSection as AdminsSectionType } from '@/features/admin/AdminsAuditSettingsSection';
import type { AdminSupportListPayload } from '@/features/admin/SupportAdminSection';

function AdminSectionSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="h-24 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
        <div className="h-24 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
        <div className="h-24 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
      </div>
      <div className="h-64 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
    </div>
  );
}

const UsersSection = dynamic(
  () => import('@/features/admin/UsersSection').then((m) => m.UsersSection),
  { loading: () => <AdminSectionSkeleton /> }
);
const BillingSection = dynamic(
  () => import('@/features/admin/BillingSection').then((m) => m.BillingSection),
  { loading: () => <AdminSectionSkeleton /> }
);
const LiveSessionsSection = dynamic(
  () => import('@/features/admin/MonitoringAndAiSection').then((m) => m.LiveSessionsSection),
  { loading: () => <AdminSectionSkeleton /> }
);
const MonitoringAndAiSection = dynamic(
  () => import('@/features/admin/MonitoringAndAiSection').then((m) => m.MonitoringAndAiSection),
  { loading: () => <AdminSectionSkeleton /> }
);
const EmailDiagnosticsPanel = dynamic(
  () => import('@/features/admin/EmailDiagnosticsPanel').then((m) => m.EmailDiagnosticsPanel),
  { loading: () => <AdminSectionSkeleton /> }
);
const ChatFeedbackSection = dynamic(
  () => import('@/features/admin/ChatFeedbackSection').then((m) => m.ChatFeedbackSection),
  { loading: () => <AdminSectionSkeleton /> }
);
const SupportAdminSection = dynamic(
  () => import('@/features/admin/SupportAdminSection').then((m) => m.SupportAdminSection),
  { loading: () => <AdminSectionSkeleton /> }
);
const AdminsSection = dynamic(
  () => import('@/features/admin/AdminsAuditSettingsSection').then((m) => m.AdminsSection),
  { loading: () => <AdminSectionSkeleton /> }
);
const AuditLogsSection = dynamic(
  () => import('@/features/admin/AdminsAuditSettingsSection').then((m) => m.AuditLogsSection),
  { loading: () => <AdminSectionSkeleton /> }
);
const SettingsSection = dynamic(
  () => import('@/features/admin/AdminsAuditSettingsSection').then((m) => m.SettingsSection),
  { loading: () => <AdminSectionSkeleton /> }
);
import type {
  AdminMe,
  AdminTab,
  AdminUserRow,
  ChatFeedbackPayload,
  DateRangeKey,
  MonitoringData,
  OverviewMetrics,
} from '@/features/admin/types';

function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

function AdminControlCenterInner({ initialTab = 'overview' }: { initialTab?: AdminTab }) {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const toast = useToast();
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [adminMe, setAdminMe] = useState<AdminMe | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = sessionStorage.getItem('cortexcode_admin_me_cache');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as AdminMe;
      if (parsed?.userId && (!user?.id || parsed.userId === user.id)) {
        return parsed;
      }
    } catch {
      // ignore invalid cache
    }
    return null;
  });
  const [accessState, setAccessState] = useState<'loading' | 'authorized' | 'forbidden' | 'backend_offline'>(() => {
    if (typeof window === 'undefined') return 'loading';
    try {
      const raw = sessionStorage.getItem('cortexcode_admin_me_cache');
      if (raw) {
        const parsed = JSON.parse(raw) as AdminMe;
        if (parsed?.userId && (!user?.id || parsed.userId === user.id)) {
          return 'authorized';
        }
      }
    } catch {
      // ignore
    }
    return 'loading';
  });
  const [backendErrorDetail, setBackendErrorDetail] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Shared filters & refresh state
  const [dateRange, setDateRange] = useState<DateRangeKey>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [tabLoading, setTabLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatusSnapshot>({
    state: 'disconnected',
    isAdminAuthorized: false,
    error: null,
  });

  // Section states
  const [overview, setOverview] = useState<OverviewMetrics | null>(null);
  const [usersData, setUsersData] = useState<{ users: AdminUserRow[]; total: number }>({ users: [], total: 0 });
  const [userSearch, setUserSearch] = useState('');
  const debouncedUserSearch = useDebouncedValue(userSearch, 300);
  const [userTier, setUserTier] = useState('all');
  const [userStatus, setUserStatus] = useState('all');
  const [userVerified, setUserVerified] = useState('all');
  const [userSortBy, setUserSortBy] = useState<'createdAt' | 'lastLoginAt' | 'name' | 'email'>('createdAt');
  const [userSortOrder, setUserSortOrder] = useState<'asc' | 'desc'>('desc');
  const [userPage, setUserPage] = useState(1);

  const getAdminErrMsg = (err: unknown, fallback: string): string => {
    const apiErr = err as { response?: { data?: { error?: { message?: string } } } };
    return apiErr?.response?.data?.error?.message || fallback;
  };

  const [liveSessions, setLiveSessions] = useState<{
    summary?: {
      totalRegistered: number;
      onlineCount: number;
      idleCount: number;
      offlineCount: number;
      activeSessionsCount: number;
    };
    onlineUsers: React.ComponentProps<typeof LiveSessionsSectionType>['onlineUsers'];
    idleUsers?: React.ComponentProps<typeof LiveSessionsSectionType>['idleUsers'];
    recentOfflineUsers?: React.ComponentProps<typeof LiveSessionsSectionType>['recentOfflineUsers'];
    activeSessions: React.ComponentProps<typeof LiveSessionsSectionType>['activeSessions'];
  }>({
    onlineUsers: [],
    idleUsers: [],
    recentOfflineUsers: [],
    activeSessions: [],
  });

  const [billingData, setBillingData] = useState<React.ComponentProps<typeof BillingSection>['data']>({
    subscriptions: [],
    payments: [],
    totalPayments: 0,
  });
  const [billingSearch, setBillingSearch] = useState('');
  const debouncedBillingSearch = useDebouncedValue(billingSearch, 300);
  const [billingStatus, setBillingStatus] = useState('all');
  const [billingMode, setBillingMode] = useState('all');
  const [billingPage, setBillingPage] = useState(1);

  const [monitoring, setMonitoring] = useState<MonitoringData | null>(null);
  const [chatFeedbackData, setChatFeedbackData] = useState<ChatFeedbackPayload | null>(null);
  const [feedbackFilter, setFeedbackFilter] = useState('all');
  const [feedbackContentType, setFeedbackContentType] = useState('all');
  const [feedbackSearch, setFeedbackSearch] = useState('');
  const debouncedFeedbackSearch = useDebouncedValue(feedbackSearch, 300);
  const [feedbackPage, setFeedbackPage] = useState(1);
  const [notificationMetrics, setNotificationMetrics] = useState<AdminNotificationMetrics | null>(null);
  const [supportUnreadCount, setSupportUnreadCount] = useState<number>(0);
  const [supportData, setSupportData] = useState<AdminSupportListPayload>({
    tickets: [],
    total: 0,
    page: 1,
    limit: 20,
    summary: {
      totalTickets: 0,
      openCount: 0,
      inProgressCount: 0,
      waitingCount: 0,
      resolvedCount: 0,
      totalUnreadAdmin: 0,
    },
    assignableAdmins: [],
  });
  const [supportSearch, setSupportSearch] = useState('');
  const debouncedSupportSearch = useDebouncedValue(supportSearch, 300);
  const [supportStatus, setSupportStatus] = useState('all');
  const [supportPriority, setSupportPriority] = useState('all');
  const [supportCategory, setSupportCategory] = useState('all');
  const [supportSortBy, setSupportSortBy] = useState<'lastMessageAt' | 'createdAt' | 'priority' | 'status'>('lastMessageAt');
  const [supportSortOrder, setSupportSortOrder] = useState<'asc' | 'desc'>('desc');
  const [supportPage, setSupportPage] = useState(1);
  const [initialSupportTicketId, setInitialSupportTicketId] = useState<string | null>(null);
  const [tabErrors, setTabErrors] = useState<Partial<Record<AdminTab, AdminApiError>>>({});
  const [notificationsError, setNotificationsError] = useState<AdminApiError | null>(null);
  const tabAbortRef = useRef<AbortController | null>(null);
  const tabReqSeqRef = useRef(0);

  const [auditLogs, setAuditLogs] = useState<React.ComponentProps<typeof AuditLogsSection>['logs']>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPage, setAuditPage] = useState(1);
  const [auditAction, setAuditAction] = useState('');

  const [adminsList, setAdminsList] = useState<React.ComponentProps<typeof AdminsSectionType>['adminsList']>({
    admins: [],
    pendingInvitations: [],
  });
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteTitle, setInviteTitle] = useState('Operations Admin');
  const [invitePerms, setInvitePerms] = useState<string[]>(['overview.read', 'users.read']);
  const [superPassword, setSuperPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [inviting, setInviting] = useState(false);
  const adminActionRef = useRef(false);
  const [createdActivationUrl, setCreatedActivationUrl] = useState<string | null>(null);
  const [generatedPassword, setGeneratedPassword] = useState<string | null>(null);

  const loadAdminContext = useCallback(async (opts?: { background?: boolean }) => {
    if (!opts?.background) {
      setAccessState('loading');
    }
    setBackendErrorDetail(null);
    try {
      const res = await apiClient.get('/api/admin/control/me', { timeout: 25000 });
      if (res.data?.success && res.data?.data) {
        const nextAdminMe = res.data.data as AdminMe;
        setAdminMe(nextAdminMe);
        setAccessState('authorized');
        try {
          sessionStorage.setItem('cortexcode_admin_me_cache', JSON.stringify(nextAdminMe));
        } catch {
          // ignore storage quota errors
        }
        return;
      }
      try {
        sessionStorage.removeItem('cortexcode_admin_me_cache');
      } catch {}
      setAdminMe(null);
      setAccessState('forbidden');
    } catch (err: unknown) {
      const classified = classifyAdminError(err, '/api/admin/control/me');
      if (classified.isAuthFailure || classified.isPermissionFailure) {
        try {
          sessionStorage.removeItem('cortexcode_admin_me_cache');
        } catch {}
        setAdminMe(null);
        setAccessState('forbidden');
      } else if (!opts?.background) {
        const reqSuffix = classified.requestId ? ` (Request ID: ${classified.requestId})` : '';
        setBackendErrorDetail(
          `${classified.status ? `HTTP ${classified.status}` : classified.code}: ${classified.message}${reqSuffix}`
        );
        setAccessState('backend_offline');
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const initialTab = params.get('tab') as AdminTab | null;
    const ticketParam = params.get('ticket');
    queueMicrotask(() => {
      if (
        initialTab &&
        ['overview', 'users', 'sessions', 'billing', 'monitoring', 'feedback', 'support', 'admins', 'audit', 'settings'].includes(initialTab)
      ) {
        setTab(initialTab);
      }
      if (ticketParam) {
        setInitialSupportTicketId(ticketParam);
      }
    });
  }, []);

  const userId = user?.id;
  useEffect(() => {
    if (authLoading || !userId) return;
    let hasCachedAdmin = false;
    try {
      const raw = sessionStorage.getItem('cortexcode_admin_me_cache');
      if (raw) {
        const parsed = JSON.parse(raw) as AdminMe;
        if (parsed?.userId && parsed.userId === userId) {
          hasCachedAdmin = true;
          queueMicrotask(() => {
            setAdminMe(parsed);
            setAccessState('authorized');
          });
        }
      }
    } catch {
      // ignore invalid cache
    }
    queueMicrotask(() => {
      void loadAdminContext({ background: hasCachedAdmin });
    });
  }, [authLoading, userId, loadAdminContext]);

  const isMainSuperAdmin = adminMe?.isMainSuperAdmin;

  const loadTabData = useCallback(async () => {
    if (accessState !== 'authorized') return;
    if (
      dateRange === 'custom' &&
      customFrom &&
      customTo &&
      customFrom > customTo &&
      (tab === 'overview' || tab === 'billing' || tab === 'monitoring')
    ) {
      return;
    }

    // Cancel any previous in-flight tab request to eliminate race conditions and stale overwrites
    tabAbortRef.current?.abort();
    const controller = new AbortController();
    tabAbortRef.current = controller;
    const reqSeq = ++tabReqSeqRef.current;

    const activeTab = tab;
    const endpointMap: Record<AdminTab, string> = {
      overview: '/api/admin/control/overview',
      users: '/api/admin/control/users',
      sessions: '/api/admin/control/live-sessions',
      billing: '/api/admin/control/subscriptions',
      monitoring: '/api/admin/control/monitoring',
      feedback: '/api/admin/control/chat-feedback',
      support: '/api/support/admin/tickets',
      audit: '/api/admin/control/audit-logs',
      admins: '/api/admin/control/admins',
      settings: '/api/admin/control/me',
    };

    setTabLoading(true);
    try {
      if (activeTab === 'overview') {
        const res = await apiClient.get('/api/admin/control/overview', {
          signal: controller.signal,
          params: {
            range: dateRange,
            ...(dateRange === 'custom' && customFrom ? { from: customFrom } : {}),
            ...(dateRange === 'custom' && customTo ? { to: customTo } : {}),
          },
        });
        if (reqSeq !== tabReqSeqRef.current) return;
        if (res.data?.success) {
          setOverview(res.data.data);
          setTabErrors((prev) => ({ ...prev, overview: undefined }));
        }
      } else if (activeTab === 'users') {
        const res = await apiClient.get('/api/admin/control/users', {
          signal: controller.signal,
          params: {
            search: debouncedUserSearch,
            tier: userTier,
            status: userStatus,
            verified: userVerified,
            sortBy: userSortBy,
            sortOrder: userSortOrder,
            page: userPage,
            limit: 20,
          },
        });
        if (reqSeq !== tabReqSeqRef.current) return;
        if (res.data?.success) {
          setUsersData(res.data.data);
          setTabErrors((prev) => ({ ...prev, users: undefined }));
        }
      } else if (activeTab === 'sessions') {
        const res = await apiClient.get('/api/admin/control/live-sessions', {
          signal: controller.signal,
        });
        if (reqSeq !== tabReqSeqRef.current) return;
        if (res.data?.success) {
          setLiveSessions(res.data.data);
          setTabErrors((prev) => ({ ...prev, sessions: undefined }));
        }
      } else if (activeTab === 'billing') {
        const res = await apiClient.get('/api/admin/control/subscriptions', {
          signal: controller.signal,
          params: {
            range: dateRange,
            ...(dateRange === 'custom' && customFrom ? { from: customFrom } : {}),
            ...(dateRange === 'custom' && customTo ? { to: customTo } : {}),
            status: billingStatus,
            mode: billingMode,
            search: debouncedBillingSearch,
            page: billingPage,
            limit: 25,
          },
        });
        if (reqSeq !== tabReqSeqRef.current) return;
        if (res.data?.success) {
          setBillingData(res.data.data);
          setTabErrors((prev) => ({ ...prev, billing: undefined }));
        }
      } else if (activeTab === 'monitoring') {
        const [monSettled, notifSettled] = await Promise.allSettled([
          apiClient.get('/api/admin/control/monitoring', {
            signal: controller.signal,
            params: {
              range: dateRange,
              ...(dateRange === 'custom' && customFrom ? { from: customFrom } : {}),
              ...(dateRange === 'custom' && customTo ? { to: customTo } : {}),
            },
          }),
          apiClient.get('/api/admin/control/notifications', {
            signal: controller.signal,
          }),
        ]);
        if (reqSeq !== tabReqSeqRef.current) return;

        if (monSettled.status === 'fulfilled' && monSettled.value.data?.success) {
          setMonitoring(monSettled.value.data.data);
          setTabErrors((prev) => ({ ...prev, monitoring: undefined }));
        } else if (monSettled.status === 'rejected' && !isRequestCanceled(monSettled.reason)) {
          const classified = classifyAdminError(monSettled.reason, '/api/admin/control/monitoring');
          setTabErrors((prev) => ({ ...prev, monitoring: classified }));
          if (classified.isAuthFailure) {
            setAccessState('forbidden');
            return;
          }
        }

        if (notifSettled.status === 'fulfilled' && notifSettled.value.data?.success) {
          setNotificationMetrics(notifSettled.value.data.data);
          setNotificationsError(null);
        } else if (notifSettled.status === 'rejected' && !isRequestCanceled(notifSettled.reason)) {
          setNotificationsError(classifyAdminError(notifSettled.reason, '/api/admin/control/notifications'));
        }
      } else if (activeTab === 'feedback') {
        const res = await apiClient.get('/api/admin/control/chat-feedback', {
          signal: controller.signal,
          timeout: 45000,
          params: {
            feedback: feedbackFilter,
            contentType: feedbackContentType,
            search: debouncedFeedbackSearch,
            page: feedbackPage,
            limit: 25,
          },
        });
        if (reqSeq !== tabReqSeqRef.current) return;
        if (res.data?.success) {
          setChatFeedbackData(res.data.data);
          setTabErrors((prev) => ({ ...prev, feedback: undefined }));
        }
      } else if (activeTab === 'support') {
        const res = await apiClient.get('/api/support/admin/tickets', {
          signal: controller.signal,
          timeout: 45000,
          params: {
            search: debouncedSupportSearch,
            status: supportStatus,
            priority: supportPriority,
            category: supportCategory,
            sortBy: supportSortBy,
            sortOrder: supportSortOrder,
            page: supportPage,
            limit: 20,
          },
        });
        if (reqSeq !== tabReqSeqRef.current) return;
        if (res.data?.success) {
          setSupportData(res.data.data);
          setTabErrors((prev) => ({ ...prev, support: undefined }));
        }
      } else if (activeTab === 'audit') {
        const res = await apiClient.get('/api/admin/control/audit-logs', {
          signal: controller.signal,
          params: { page: auditPage, limit: 30, action: auditAction },
        });
        if (reqSeq !== tabReqSeqRef.current) return;
        if (res.data?.success) {
          setAuditLogs(res.data.data.logs || []);
          setAuditTotal(res.data.data.total || 0);
          setTabErrors((prev) => ({ ...prev, audit: undefined }));
        }
      } else if (activeTab === 'admins' && adminMe?.isMainSuperAdmin) {
        const res = await apiClient.get('/api/admin/control/admins', {
          signal: controller.signal,
        });
        if (reqSeq !== tabReqSeqRef.current) return;
        if (res.data?.success) {
          setAdminsList(res.data.data);
          setTabErrors((prev) => ({ ...prev, admins: undefined }));
        }
      }
      setLastUpdated(new Date());
    } catch (err: unknown) {
      if (isRequestCanceled(err) || reqSeq !== tabReqSeqRef.current) return;
      const classified = classifyAdminError(err, endpointMap[activeTab]);
      setTabErrors((prev) => ({ ...prev, [activeTab]: classified }));
      if (classified.isAuthFailure) {
        setAccessState('forbidden');
      }
    } finally {
      if (reqSeq === tabReqSeqRef.current) {
        setTabLoading(false);
      }
    }
  }, [
    accessState,
    tab,
    dateRange,
    customFrom,
    customTo,
    debouncedUserSearch,
    userTier,
    userStatus,
    userVerified,
    userSortBy,
    userSortOrder,
    userPage,
    billingStatus,
    billingMode,
    debouncedBillingSearch,
    billingPage,
    auditPage,
    auditAction,
    debouncedSupportSearch,
    supportStatus,
    supportPriority,
    supportCategory,
    supportSortBy,
    supportSortOrder,
    supportPage,
    feedbackFilter,
    feedbackContentType,
    debouncedFeedbackSearch,
    feedbackPage,
    isMainSuperAdmin,
  ]);

  const tabRef = useRef(tab);
  const loadTabDataRef = useRef(loadTabData);
  const toastRef = useRef(toast);

  useEffect(() => {
    tabRef.current = tab;
    loadTabDataRef.current = loadTabData;
    toastRef.current = toast;
  }, [tab, loadTabData, toast]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadTabData();
    });
    return () => {
      tabAbortRef.current?.abort();
    };
  }, [loadTabData]);

  useEffect(() => {
    if (accessState !== 'authorized') return;

    const EVENT_TABS_MAP: Record<RealtimeAdminEvent['type'], AdminTab[]> = {
      payment: ['overview', 'billing', 'users'],
      subscription_updated: ['overview', 'billing', 'users'],
      ai_usage: ['overview', 'monitoring'],
      file_upload: ['overview', 'monitoring'],
      project_created: ['overview', 'monitoring'],
      user_registered: ['overview', 'users', 'sessions'],
      user_login: ['overview', 'users', 'sessions'],
      activity: ['overview', 'sessions'],
      notification: ['monitoring'],
      admin_audit: ['overview', 'audit', 'admins'],
      support_ticket: ['overview', 'support'],
      chat_feedback: ['overview', 'feedback'],
    };

    let lastEventAt = new Date().toISOString();
    let hasConnectedOnce = false;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleSelectiveRefresh = (evtType?: RealtimeAdminEvent['type'], force = false) => {
      if (!force && evtType) {
        const affectedTabs = EVENT_TABS_MAP[evtType] || ['overview'];
        if (!affectedTabs.includes(tabRef.current)) {
          return;
        }
      }
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        void loadTabDataRef.current();
      }, 400);
    };

    const unsubscribeStatus = subscribeRealtimeStatus(setRealtimeStatus);
    const socket = getRealtimeSocket();

    const refreshSupportBadge = () => {
      apiClient
        .get('/api/support/admin/unread-count')
        .then((res) => {
          const count = Number(res.data?.data?.unreadCount ?? 0);
          if (!Number.isNaN(count)) setSupportUnreadCount(count);
        })
        .catch(() => {});
    };

    refreshSupportBadge();

    const handleAdminEvent = (evt: RealtimeAdminEvent) => {
      if (!evt?.eventId || isDuplicateRealtimeEvent(evt.eventId)) return;
      if (evt.createdAt) lastEventAt = evt.createdAt;
      if (evt.type === 'support_ticket') {
        refreshSupportBadge();
      }
      scheduleSelectiveRefresh(evt.type);
      if (evt.title) {
        toastRef.current.showInfo(evt.title, evt.summary);
      }
    };

    const handleReconnected = (payload: { isAdmin?: boolean }) => {
      if (!payload?.isAdmin) return;
      if (hasConnectedOnce) {
        // Recover missed events during disconnect and resync authoritative PostgreSQL state
        socket?.emit('admin:sync', { since: lastEventAt });
        refreshSupportBadge();
        scheduleSelectiveRefresh(undefined, true);
      }
      hasConnectedOnce = true;
    };

    const handleSyncResult = (payload: { events?: RealtimeAdminEvent[] }) => {
      const missed = Array.isArray(payload?.events) ? payload.events : [];
      let needsRefresh = false;
      for (const evt of missed) {
        if (!evt?.eventId || isDuplicateRealtimeEvent(evt.eventId)) continue;
        if (evt.createdAt) lastEventAt = evt.createdAt;
        const affectedTabs = EVENT_TABS_MAP[evt.type] || ['overview'];
        if (affectedTabs.includes(tabRef.current)) needsRefresh = true;
      }
      if (needsRefresh) {
        scheduleSelectiveRefresh(undefined, true);
      }
    };

    socket?.on('admin:event', handleAdminEvent);
    socket?.on('realtime:connected', handleReconnected);
    socket?.on('admin:sync_result', handleSyncResult);

    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void loadTabDataRef.current();
      }
    }, 60_000);

    return () => {
      unsubscribeStatus();
      socket?.off('admin:event', handleAdminEvent);
      socket?.off('realtime:connected', handleReconnected);
      socket?.off('admin:sync_result', handleSyncResult);
      if (refreshTimer) clearTimeout(refreshTimer);
      clearInterval(timer);
    };
  }, [accessState]);

  const navigateToTab = useCallback(
    (nextTab: AdminTab) => {
      setTab(nextTab);
      const target = nextTab === 'overview' ? '/admin' : `/admin/${nextTab}`;
      router.push(target);
    },
    [router]
  );

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([loadTabData(), new Promise((resolve) => setTimeout(resolve, 400))]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleToggleUserStatus = async (userId: string, nextStatus: 'active' | 'suspended', reason?: string) => {
    try {
      await apiClient.patch(`/api/admin/control/users/${userId}/status`, { status: nextStatus, reason });
      setStatusMsg({ type: 'success', text: `User account marked ${nextStatus}.` });
      void loadTabData();
    } catch (err: unknown) {
      setStatusMsg({ type: 'error', text: getAdminErrMsg(err, 'Action failed.') });
    }
  };

  const handleRevokeUserSessions = async (userId: string) => {
    try {
      await apiClient.post(`/api/admin/control/users/${userId}/revoke-sessions`);
      setStatusMsg({ type: 'success', text: 'All active sessions revoked for user.' });
      void loadTabData();
    } catch (err: unknown) {
      setStatusMsg({ type: 'error', text: getAdminErrMsg(err, 'Revocation failed.') });
    }
  };

  const handleRequestOtp = async () => {
    setStatusMsg(null);
    if (!superPassword.trim()) {
      const msg = 'Enter your current Super Admin password first before requesting an OTP.';
      setStatusMsg({ type: 'error', text: msg });
      return { ok: false, error: msg };
    }
    try {
      const res = await apiClient.post(
        '/api/admin/control/otp/request',
        { purpose: 'create_secondary_admin', currentPassword: superPassword },
        { timeout: 25000 }
      );
      return {
        ok: true,
        expiresAt: res.data?.data?.expiresAt,
        cooldownSeconds: res.data?.data?.cooldownSeconds || 60,
      };
    } catch (err: unknown) {
      const msg = getAdminErrMsg(err, 'Failed to send OTP.');
      setStatusMsg({ type: 'error', text: msg });
      return {
        ok: false,
        error: msg,
      };
    }
  };

  const handleCreateAdminDirect = async (
    e?: React.FormEvent,
    otpOverride?: string
  ): Promise<{ ok: boolean; message: string }> => {
    e?.preventDefault();
    if (inviting || adminActionRef.current) {
      return { ok: false, message: 'Admin creation is already in progress.' };
    }
    const finalOtp = (otpOverride ?? otpCode).trim();
    if (!inviteEmail.trim() || !inviteName.trim()) {
      const msg = 'Enter the new admin email and full name.';
      setStatusMsg({ type: 'error', text: msg });
      return { ok: false, message: msg };
    }
    if (!superPassword.trim()) {
      const msg = 'Enter your current Super Admin password.';
      setStatusMsg({ type: 'error', text: msg });
      return { ok: false, message: msg };
    }
    if (!/^\d{6}$/.test(finalOtp)) {
      const msg = 'Enter the 6-digit email OTP.';
      setStatusMsg({ type: 'error', text: msg });
      return { ok: false, message: msg };
    }

    adminActionRef.current = true;
    setInviting(true);
    setStatusMsg(null);
    setCreatedActivationUrl(null);
    setGeneratedPassword(null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35000);
    try {
      const res = await apiClient.post(
        '/api/admin/control/admins/create',
        {
          email: inviteEmail.trim(),
          name: inviteName.trim(),
          title: inviteTitle.trim(),
          permissions: invitePerms,
          currentPassword: superPassword,
          otpCode: finalOtp,
        },
        { timeout: 35000, signal: controller.signal }
      );
      setGeneratedPassword(res.data?.data?.generatedPassword || null);
      const emailInfo = res.data?.data?.admin?.emailNotification;
      setInviteEmail('');
      setInviteName('');
      setSuperPassword('');
      setOtpCode('');
      let msg: string;
      if (emailInfo?.sent || emailInfo?.status === 'provider_accepted') {
        msg = 'Secondary admin created and secure setup email accepted by provider.';
        setStatusMsg({ type: 'success', text: msg });
        toast.showSuccess('Admin Created & Notified', msg);
      } else if (emailInfo?.status === 'queued') {
        msg = 'Secondary admin created. Setup email is queued for background delivery.';
        setStatusMsg({ type: 'success', text: msg });
        toast.showInfo('Admin Created · Email Queued', msg);
      } else {
        msg = emailInfo?.error
          ? `Secondary admin created. Email delivery warning: ${emailInfo.error}`
          : 'Secondary admin created with auto-generated password.';
        setStatusMsg({ type: 'success', text: msg });
        toast.showWarning('Admin Created', msg);
      }
      void loadTabData();
      return { ok: true, message: msg };
    } catch (err: unknown) {
      const isTimeout = isRequestCanceled(err);
      const msg = isTimeout
        ? 'Request timed out while creating the secondary admin. Refreshing list to check status...'
        : getAdminErrMsg(err, 'Admin creation failed.');
      setStatusMsg({ type: 'error', text: msg });
      if (isTimeout) {
        void loadTabData();
      }
      return { ok: false, message: msg };
    } finally {
      clearTimeout(timer);
      adminActionRef.current = false;
      setInviting(false);
    }
  };

  const handleInviteAdmin = async (
    e?: React.FormEvent,
    otpOverride?: string
  ): Promise<{ ok: boolean; message: string }> => {
    e?.preventDefault();
    if (inviting || adminActionRef.current) {
      return { ok: false, message: 'Invitation request is already in progress.' };
    }
    const finalOtp = (otpOverride ?? otpCode).trim();
    if (!inviteEmail.trim() || !inviteName.trim()) {
      const msg = 'Enter the new admin email and full name.';
      setStatusMsg({ type: 'error', text: msg });
      return { ok: false, message: msg };
    }
    if (!superPassword.trim()) {
      const msg = 'Enter your current Super Admin password.';
      setStatusMsg({ type: 'error', text: msg });
      return { ok: false, message: msg };
    }
    if (!/^\d{6}$/.test(finalOtp)) {
      const msg = 'Enter the 6-digit email OTP.';
      setStatusMsg({ type: 'error', text: msg });
      return { ok: false, message: msg };
    }

    adminActionRef.current = true;
    setInviting(true);
    setStatusMsg(null);
    setCreatedActivationUrl(null);
    setGeneratedPassword(null);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 35000);
    try {
      const res = await apiClient.post(
        '/api/admin/control/admins/invite',
        {
          email: inviteEmail.trim(),
          name: inviteName.trim(),
          title: inviteTitle.trim(),
          permissions: invitePerms,
          currentPassword: superPassword,
          otpCode: finalOtp,
        },
        { timeout: 35000, signal: controller.signal }
      );
      setCreatedActivationUrl(res.data?.data?.activationUrl || null);
      const emailInfo = res.data?.data?.emailNotification;
      setInviteEmail('');
      setInviteName('');
      setSuperPassword('');
      setOtpCode('');
      let msg: string;
      if (emailInfo?.sent || emailInfo?.status === 'provider_accepted') {
        msg = 'Secondary admin invitation created and email accepted by provider.';
        setStatusMsg({ type: 'success', text: msg });
      } else if (emailInfo?.status === 'queued') {
        msg = 'Secondary admin invitation created; email queued for delivery.';
        setStatusMsg({ type: 'success', text: msg });
      } else {
        msg = emailInfo?.error
          ? `Invitation created, but email delivery failed: ${emailInfo.error}`
          : 'Secondary admin invitation created with single-use activation link.';
        setStatusMsg({ type: 'success', text: msg });
      }
      void loadTabData();
      return { ok: true, message: msg };
    } catch (err: unknown) {
      const isTimeout = isRequestCanceled(err);
      const msg = isTimeout
        ? 'Request timed out while sending the invitation. Refreshing list to check status...'
        : getAdminErrMsg(err, 'Invitation failed.');
      setStatusMsg({ type: 'error', text: msg });
      if (isTimeout) {
        void loadTabData();
      }
      return { ok: false, message: msg };
    } finally {
      clearTimeout(timer);
      adminActionRef.current = false;
      setInviting(false);
    }
  };

  if (accessState === 'loading') {
    return (
      <div className="min-h-screen bg-[var(--bg-primary)] flex items-center justify-center gap-2.5 text-xs text-[var(--text-muted)]">
        <Loader2 className="w-5 h-5 animate-spin text-[#2563EB]" />
        <span>Verifying Administrator Authority...</span>
      </div>
    );
  }

  if (accessState === 'forbidden') {
    return (
      <div className="min-h-screen bg-[var(--bg-primary)] flex items-center justify-center p-6">
        <div className="max-w-lg w-full p-6 rounded-2xl bg-[var(--bg-card)] border border-rose-500/30 text-center space-y-3">
          <ShieldAlert className="w-10 h-10 text-rose-500 mx-auto" />
          <h2 className="text-lg font-bold text-[var(--text-primary)]">403 — Administrator Access Required</h2>
          <p className="text-xs text-[var(--text-secondary)]">
            This Control Center is restricted to the Main Admin (<code>yashashyashash1@gmail.com</code>) and authorized Secondary Admins.
            Current account: <strong>{user?.email || 'Guest'}</strong>.
          </p>
          <Link href="/workspace" className="inline-flex px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold">
            Return to Workspace
          </Link>
        </div>
      </div>
    );
  }

  if (accessState === 'backend_offline' || !adminMe) {
    return (
      <div className="min-h-screen bg-[var(--bg-primary)] flex items-center justify-center p-6">
        <div className="max-w-xl w-full p-6 rounded-2xl bg-[var(--bg-card)] border border-amber-500/30 space-y-3">
          <div className="flex items-center gap-2 text-amber-500">
            <AlertCircle className="w-5 h-5" />
            <h2 className="text-base font-bold">Express Backend &amp; PostgreSQL Required</h2>
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            The CortexCode Admin Dashboard never displays mock users or fabricated metrics. Ensure PostgreSQL and the
            Express API server are running, then retry.
          </p>
          {backendErrorDetail && (
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] font-mono text-amber-500 break-all">
              Diagnostic: {backendErrorDetail}
            </div>
          )}
          <button
            type="button"
            onClick={() => void loadAdminContext()}
            className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  return (
    <AdminShell
      adminMe={adminMe}
      activeTab={tab}
      onTabChange={navigateToTab}
      dateRange={dateRange}
      onDateRangeChange={setDateRange}
      customFrom={customFrom}
      customTo={customTo}
      onCustomFromChange={setCustomFrom}
      onCustomToChange={setCustomTo}
      refreshing={refreshing}
      onRefresh={() => void handleRefresh()}
      lastUpdated={lastUpdated}
      realtimeState={
        realtimeStatus.state === 'connected' && realtimeStatus.isAdminAuthorized
          ? 'connected'
          : realtimeStatus.state === 'connected'
            ? 'error'
            : realtimeStatus.state
      }
      realtimeError={
        realtimeStatus.state === 'connected' && !realtimeStatus.isAdminAuthorized
          ? 'Admin realtime channel not authorized'
          : realtimeStatus.error
      }
      onReconnectRealtime={reconnectRealtimeSocket}
      supportBadgeCount={
        tab === 'support' && supportData.summary
          ? supportData.summary.totalUnreadAdmin
          : supportUnreadCount
      }
    >
      {statusMsg && (
        <div
          className={`mb-4 px-4 py-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            statusMsg.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-500'
          }`}
        >
          <span className="flex items-center gap-2">
            {statusMsg.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            {statusMsg.text}
          </span>
          <button type="button" onClick={() => setStatusMsg(null)} className="text-[11px] underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {tabErrors[tab] && (
        <AdminErrorBanner
          error={tabErrors[tab]!}
          hasCachedData={
            (tab === 'overview' && Boolean(overview)) ||
            (tab === 'users' && usersData.users.length > 0) ||
            (tab === 'sessions' && (liveSessions.onlineUsers.length > 0 || liveSessions.activeSessions.length > 0)) ||
            (tab === 'billing' && billingData.payments.length > 0) ||
            (tab === 'monitoring' && Boolean(monitoring)) ||
            (tab === 'feedback' && Boolean(chatFeedbackData)) ||
            (tab === 'support' && supportData.tickets.length > 0) ||
            (tab === 'audit' && auditLogs.length > 0) ||
            (tab === 'admins' && adminsList.admins.length > 0)
          }
          retrying={refreshing || tabLoading}
          onRetry={() => void handleRefresh()}
          onDismiss={() => setTabErrors((prev) => ({ ...prev, [tab]: undefined }))}
        />
      )}

      {tab === 'monitoring' && notificationsError && (
        <AdminErrorBanner
          error={notificationsError}
          hasCachedData={Boolean(notificationMetrics)}
          retrying={refreshing || tabLoading}
          onRetry={() => void handleRefresh()}
          onDismiss={() => setNotificationsError(null)}
        />
      )}

      {tab === 'overview' && (
        <OverviewSection
          data={overview}
          loading={tabLoading}
          onNavigateTab={navigateToTab}
          onRetry={() => void handleRefresh()}
        />
      )}

      {tab === 'users' && (
        <UsersSection
          users={usersData.users}
          total={usersData.total}
          page={userPage}
          limit={20}
          loading={tabLoading}
          search={userSearch}
          tier={userTier}
          status={userStatus}
          verified={userVerified}
          sortBy={userSortBy}
          sortOrder={userSortOrder}
          onSearchChange={(v) => {
            setUserSearch(v);
            setUserPage(1);
          }}
          onTierChange={(v) => {
            setUserTier(v);
            setUserPage(1);
          }}
          onStatusChange={(v) => {
            setUserStatus(v);
            setUserPage(1);
          }}
          onVerifiedChange={(v) => {
            setUserVerified(v);
            setUserPage(1);
          }}
          onSortChange={(col) => {
            if (userSortBy === col) {
              setUserSortOrder((o) => (o === 'desc' ? 'asc' : 'desc'));
            } else {
              setUserSortBy(col);
              setUserSortOrder('desc');
            }
            setUserPage(1);
          }}
          onPageChange={setUserPage}
          onToggleStatus={handleToggleUserStatus}
          onRevokeSessions={handleRevokeUserSessions}
        />
      )}

      {tab === 'sessions' && (
        <LiveSessionsSection
          summary={liveSessions.summary}
          onlineUsers={liveSessions.onlineUsers}
          idleUsers={liveSessions.idleUsers}
          recentOfflineUsers={liveSessions.recentOfflineUsers}
          activeSessions={liveSessions.activeSessions}
          loading={tabLoading}
          onRevokeUserSessions={handleRevokeUserSessions}
        />
      )}

      {tab === 'billing' && (
        <BillingSection
          data={billingData}
          loading={tabLoading}
          search={billingSearch}
          statusFilter={billingStatus}
          modeFilter={billingMode}
          page={billingPage}
          onSearchChange={(v) => {
            setBillingSearch(v);
            setBillingPage(1);
          }}
          onStatusChange={(v) => {
            setBillingStatus(v);
            setBillingPage(1);
          }}
          onModeChange={(v) => {
            setBillingMode(v);
            setBillingPage(1);
          }}
          onPageChange={setBillingPage}
        />
      )}

      {tab === 'monitoring' && (
        <div className="space-y-6">
          <MonitoringAndAiSection data={monitoring} notificationMetrics={notificationMetrics} loading={tabLoading} />
          {adminMe.isMainSuperAdmin && <EmailDiagnosticsPanel defaultRecipient={adminMe.email} />}
        </div>
      )}

      {tab === 'feedback' && (
        <ChatFeedbackSection
          data={chatFeedbackData}
          loading={tabLoading}
          feedbackFilter={feedbackFilter}
          contentTypeFilter={feedbackContentType}
          search={feedbackSearch}
          page={feedbackPage}
          onFeedbackFilterChange={(v) => {
            setFeedbackFilter(v);
            setFeedbackPage(1);
          }}
          onContentTypeFilterChange={(v) => {
            setFeedbackContentType(v);
            setFeedbackPage(1);
          }}
          onSearchChange={(v) => {
            setFeedbackSearch(v);
            setFeedbackPage(1);
          }}
          onPageChange={setFeedbackPage}
        />
      )}

      {tab === 'support' && (
        <SupportAdminSection
          data={supportData}
          loading={tabLoading}
          search={supportSearch}
          status={supportStatus}
          priority={supportPriority}
          category={supportCategory}
          sortBy={supportSortBy}
          sortOrder={supportSortOrder}
          page={supportPage}
          initialTicketId={initialSupportTicketId}
          onSearchChange={(v) => {
            setSupportSearch(v);
            setSupportPage(1);
          }}
          onStatusChange={(v) => {
            setSupportStatus(v);
            setSupportPage(1);
          }}
          onPriorityChange={(v) => {
            setSupportPriority(v);
            setSupportPage(1);
          }}
          onCategoryChange={(v) => {
            setSupportCategory(v);
            setSupportPage(1);
          }}
          onSortChange={(col) => {
            if (supportSortBy === col) {
              setSupportSortOrder((o) => (o === 'desc' ? 'asc' : 'desc'));
            } else {
              setSupportSortBy(col);
              setSupportSortOrder('desc');
            }
            setSupportPage(1);
          }}
          onPageChange={setSupportPage}
          onRefreshList={() => void loadTabData()}
        />
      )}

      {tab === 'admins' && adminMe.isMainSuperAdmin && (
        <AdminsSection
          adminsList={adminsList}
          inviteEmail={inviteEmail}
          inviteName={inviteName}
          inviteTitle={inviteTitle}
          invitePerms={invitePerms}
          superPassword={superPassword}
          otpCode={otpCode}
          inviting={inviting}
          createdActivationUrl={createdActivationUrl}
          generatedPassword={generatedPassword}
          onInviteEmailChange={setInviteEmail}
          onInviteNameChange={setInviteName}
          onInviteTitleChange={setInviteTitle}
          onTogglePerm={(p) =>
            setInvitePerms((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]))
          }
          onApplyPreset={(perms) => setInvitePerms(perms)}
          onSuperPasswordChange={setSuperPassword}
          onOtpCodeChange={setOtpCode}
          onRequestOtp={handleRequestOtp}
          onSubmitInvite={(e, otpOverride) => handleInviteAdmin(e, otpOverride)}
          onCreateDirect={(e, otpOverride) => handleCreateAdminDirect(e, otpOverride)}
          onUpdatePermissions={async (userId, permissions) => {
            try {
              await apiClient.put(`/api/admin/control/admins/${userId}/permissions`, { permissions });
              setStatusMsg({ type: 'success', text: 'Administrator permissions updated.' });
              void loadTabData();
            } catch (err: unknown) {
              setStatusMsg({ type: 'error', text: getAdminErrMsg(err, 'Failed to update permissions.') });
              throw err;
            }
          }}
          onSetAdminStatus={async (userId, status) => {
            try {
              await apiClient.patch(`/api/admin/control/admins/${userId}/status`, { status });
              setStatusMsg({ type: 'success', text: `Administrator status set to ${status}.` });
              void loadTabData();
            } catch (err: unknown) {
              setStatusMsg({ type: 'error', text: getAdminErrMsg(err, 'Failed to update administrator status.') });
              throw err;
            }
          }}
          onDeleteAdmin={async (userId) => {
            try {
              await apiClient.delete(`/api/admin/control/admins/${userId}`);
              setStatusMsg({ type: 'success', text: 'Secondary administrator permanently removed.' });
              void loadTabData();
            } catch (err: unknown) {
              setStatusMsg({ type: 'error', text: getAdminErrMsg(err, 'Failed to remove secondary administrator.') });
              throw err;
            }
          }}
          onRevokeAllSecondary={async () => {
            try {
              await apiClient.post('/api/admin/control/admins/revoke-all-sessions');
              setStatusMsg({ type: 'success', text: 'All secondary admin sessions revoked immediately.' });
              void loadTabData();
            } catch (err: unknown) {
              setStatusMsg({ type: 'error', text: getAdminErrMsg(err, 'Failed to revoke secondary sessions.') });
              throw err;
            }
          }}
          onRefreshAdmins={() => void loadTabData()}
          onNotify={(type, text) => setStatusMsg({ type, text })}
        />
      )}

      {tab === 'audit' && (
        <AuditLogsSection
          logs={auditLogs}
          total={auditTotal}
          page={auditPage}
          limit={30}
          actionFilter={auditAction}
          onActionFilterChange={(v) => {
            setAuditAction(v);
            setAuditPage(1);
          }}
          onPageChange={setAuditPage}
        />
      )}

      {tab === 'settings' && <SettingsSection />}
    </AdminShell>
  );
}

export function AdminControlCenter({ initialTab = 'overview' }: { initialTab?: AdminTab }) {
  return (
    <ProtectedRoute>
      <AdminControlCenterInner initialTab={initialTab} />
    </ProtectedRoute>
  );
}

export default AdminControlCenter;
