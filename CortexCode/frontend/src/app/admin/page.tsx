'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ShieldAlert,
  LayoutDashboard,
  Users,
  Activity,
  CreditCard,
  BarChart3,
  Server,
  UserCog,
  FileCheck2,
  Settings,
  Loader2,
  Search,
  RefreshCw,
  Lock,
  Mail,
  CheckCircle2,
  AlertCircle,
  Ban,
  LogOut,
  Plus,
} from 'lucide-react';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { useAuth } from '@/providers/AuthProvider';
import { apiClient } from '@/lib/apiClient';

type AdminTab =
  | 'overview'
  | 'users'
  | 'sessions'
  | 'billing'
  | 'analytics'
  | 'monitoring'
  | 'admins'
  | 'audit'
  | 'settings';

const ADMIN_TABS: Array<{
  id: AdminTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  superOnly?: boolean;
}> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'sessions', label: 'Live Sessions', icon: Activity },
  { id: 'billing', label: 'Subscriptions & Payments', icon: CreditCard },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 },
  { id: 'monitoring', label: 'Platform Monitoring', icon: Server },
  { id: 'admins', label: 'Admin Management', icon: UserCog, superOnly: true },
  { id: 'audit', label: 'Audit Logs', icon: FileCheck2 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const ALL_PERMISSIONS = [
  'overview.read',
  'users.read',
  'users.manage',
  'sessions.manage',
  'subscriptions.read',
  'subscriptions.manage',
  'analytics.read',
  'monitoring.read',
  'audit.read',
  'settings.manage',
];

function AdminControlCenterInner() {
  const { user, loading: authLoading } = useAuth();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [adminMe, setAdminMe] = useState<{
    email: string;
    level: 'MAIN_SUPER_ADMIN' | 'SECONDARY_ADMIN';
    isMainSuperAdmin: boolean;
    permissions: string[];
  } | null>(null);
  const [accessState, setAccessState] = useState<'loading' | 'authorized' | 'forbidden' | 'backend_offline'>('loading');
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Live section states
  const [overview, setOverview] = useState<any>(null);
  const [usersData, setUsersData] = useState<{ users: any[]; total: number }>({ users: [], total: 0 });
  const [userSearch, setUserSearch] = useState('');
  const [userTier, setUserTier] = useState<'all' | 'free' | 'pro'>('all');
  const [liveSessions, setLiveSessions] = useState<{ onlineUsers: any[]; activeSessions: any[] }>({
    onlineUsers: [],
    activeSessions: [],
  });
  const [billingData, setBillingData] = useState<{ subscriptions: any[]; payments: any[] }>({
    subscriptions: [],
    payments: [],
  });
  const [monitoring, setMonitoring] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [adminsList, setAdminsList] = useState<{ admins: any[]; pendingInvitations: any[] }>({
    admins: [],
    pendingInvitations: [],
  });

  // Invite Secondary Admin form (Main Super Admin only)
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteTitle, setInviteTitle] = useState('Operations Admin');
  const [invitePerms, setInvitePerms] = useState<string[]>(['overview.read', 'users.read']);
  const [superPassword, setSuperPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSending, setOtpSending] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [livePolling, setLivePolling] = useState(true);
  const [dateRange, setDateRange] = useState<'all' | 'today' | 'yesterday' | '7d' | '30d' | 'custom'>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [createdActivationUrl, setCreatedActivationUrl] = useState<string | null>(null);

  const loadAdminContext = useCallback(async () => {
    setAccessState('loading');
    try {
      const res = await apiClient.get('/api/admin/control/me', { timeout: 2500 });
      if (res.data?.success && res.data?.data) {
        setAdminMe(res.data.data);
        setAccessState('authorized');
        return;
      }
      setAccessState('forbidden');
    } catch (err: any) {
      const code = err?.response?.status;
      if (code === 401 || code === 403) {
        setAccessState('forbidden');
      } else {
        setAccessState('backend_offline');
      }
    }
  }, []);

  useEffect(() => {
    if (!authLoading) {
      loadAdminContext();
    }
  }, [authLoading, loadAdminContext]);

  const loadTabData = useCallback(async () => {
    if (accessState !== 'authorized') return;
    try {
      if (tab === 'overview' || tab === 'analytics') {
        const params = new URLSearchParams({ range: dateRange });
        if (dateRange === 'custom') {
          if (customFrom) params.set('from', customFrom);
          if (customTo) params.set('to', customTo);
        }
        const res = await apiClient.get(`/api/admin/control/overview?${params.toString()}`);
        setOverview(res.data.data);
      } else if (tab === 'users') {
        const res = await apiClient.get(
          `/api/admin/control/users?search=${encodeURIComponent(userSearch)}&tier=${userTier}`
        );
        setUsersData(res.data.data);
      } else if (tab === 'sessions') {
        const res = await apiClient.get('/api/admin/control/live-sessions');
        setLiveSessions(res.data.data);
      } else if (tab === 'billing') {
        const res = await apiClient.get('/api/admin/control/subscriptions');
        setBillingData(res.data.data);
      } else if (tab === 'monitoring') {
        const res = await apiClient.get('/api/admin/control/monitoring');
        setMonitoring(res.data.data);
      } else if (tab === 'audit') {
        const res = await apiClient.get('/api/admin/control/audit-logs');
        setAuditLogs(res.data.data?.logs || []);
      } else if (tab === 'admins' && adminMe?.isMainSuperAdmin) {
        const res = await apiClient.get('/api/admin/control/admins');
        setAdminsList(res.data.data);
      }
    } catch (err: any) {
      setStatusMsg({
        type: 'error',
        text: err?.response?.data?.error?.message || 'Unable to fetch section data.',
      });
    }
  }, [accessState, tab, userSearch, userTier, dateRange, customFrom, customTo, adminMe?.isMainSuperAdmin]);

  useEffect(() => {
    loadTabData();
  }, [loadTabData]);

  useEffect(() => {
    if (!livePolling || accessState !== 'authorized') return;
    const timer = setInterval(() => {
      void loadTabData();
    }, 15_000);
    return () => clearInterval(timer);
  }, [livePolling, accessState, loadTabData]);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([
        loadTabData(),
        new Promise((resolve) => setTimeout(resolve, 450)),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleRequestOtp = async () => {
    setOtpSending(true);
    setStatusMsg(null);
    try {
      await apiClient.post('/api/admin/control/otp/request', { purpose: 'create_secondary_admin' });
      setStatusMsg({ type: 'success', text: '6-digit verification OTP dispatched to your Super Admin email.' });
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.response?.data?.error?.message || 'Failed to send OTP.' });
    } finally {
      setOtpSending(false);
    }
  };

  const handleInviteAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviting(true);
    setStatusMsg(null);
    setCreatedActivationUrl(null);
    try {
      const res = await apiClient.post('/api/admin/control/admins/invite', {
        email: inviteEmail.trim(),
        name: inviteName.trim(),
        title: inviteTitle.trim(),
        permissions: invitePerms,
        currentPassword: superPassword,
        otpCode: otpCode.trim(),
      });
      setCreatedActivationUrl(res.data?.data?.activationUrl || null);
      setInviteEmail('');
      setInviteName('');
      setSuperPassword('');
      setOtpCode('');
      setStatusMsg({ type: 'success', text: 'Secondary admin invitation created with single-use activation link.' });
      loadTabData();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.response?.data?.error?.message || 'Invitation failed.' });
    } finally {
      setInviting(false);
    }
  };

  const handleToggleUserStatus = async (userId: string, nextStatus: 'active' | 'suspended') => {
    try {
      await apiClient.patch(`/api/admin/control/users/${userId}/status`, { status: nextStatus });
      setStatusMsg({ type: 'success', text: `User account marked ${nextStatus}.` });
      loadTabData();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.response?.data?.error?.message || 'Action failed.' });
    }
  };

  const handleRevokeUserSessions = async (userId: string) => {
    try {
      await apiClient.post(`/api/admin/control/users/${userId}/revoke-sessions`);
      setStatusMsg({ type: 'success', text: 'All active sessions revoked for user.' });
      loadTabData();
    } catch (err: any) {
      setStatusMsg({ type: 'error', text: err?.response?.data?.error?.message || 'Revocation failed.' });
    }
  };

  if (accessState === 'loading') {
    return (
      <div className="flex items-center justify-center py-20 text-xs text-[var(--text-muted)] gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-[#2563EB]" />
        <span>Verifying Administrator Authority...</span>
      </div>
    );
  }

  if (accessState === 'forbidden') {
    return (
      <div className="max-w-xl mx-auto my-12 p-6 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-rose-500 mx-auto" />
        <h2 className="text-lg font-bold text-[var(--text-primary)]">403 — Administrator Access Required</h2>
        <p className="text-xs text-[var(--text-secondary)]">
          This Control Center is restricted exclusively to the Main Super Admin (<code>yashashyashash1@gmail.com</code>)
          and authorized Secondary Administrators. Current account: <strong>{user?.email || 'Guest'}</strong>.
        </p>
        <Link
          href="/workspace"
          className="inline-flex px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold"
        >
          Return to Workspace
        </Link>
      </div>
    );
  }

  if (accessState === 'backend_offline') {
    return (
      <div className="max-w-2xl mx-auto my-12 p-6 rounded-2xl bg-[var(--bg-card)] border border-amber-500/30 space-y-3">
        <div className="flex items-center gap-2.5 text-amber-400">
          <AlertCircle className="w-5 h-5" />
          <h2 className="text-base font-bold">Express Backend &amp; PostgreSQL Required for Live Admin Control</h2>
        </div>
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          The Super Admin Control Center never displays mock users, fake revenue, or simulated permissions. Start PostgreSQL,
          Redis, and <code>backend/api</code> on port <code>3001</code>, run <code>npx prisma migrate deploy</code>, and
          bootstrap <code>yashashyashash1@gmail.com</code> with <code>src/scripts/bootstrapSuperAdmin.ts</code>.
        </p>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={loadAdminContext}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry Connection
          </button>
          <Link
            href="/admin/ai-providers"
            className="px-4 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)]"
          >
            AI Provider Controls
          </Link>
        </div>
      </div>
    );
  }

  const visibleTabs = ADMIN_TABS.filter((t) => !t.superOnly || adminMe?.isMainSuperAdmin);

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-12 animate-auth-card">
      {/* Admin Header */}
      <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-lg font-bold text-[var(--text-primary)]">CortexCode Super Admin Control Center</h1>
            <span className="px-2.5 py-0.5 rounded-full bg-[#2563EB]/15 border border-[#2563EB]/30 text-[#38BDF8] text-[10px] font-bold">
              {adminMe?.isMainSuperAdmin ? 'MAIN SUPER ADMIN' : 'SECONDARY ADMIN'}
            </span>
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-0.5">
            Signed in as {adminMe?.email} · Granular RBAC &amp; immutable audit logging active
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLivePolling((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
              livePolling
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                : 'bg-[var(--bg-secondary)] border-[var(--border-default)] text-[var(--text-muted)]'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${livePolling ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'}`} />
            <span>{livePolling ? 'Live (15s)' : 'Paused'}</span>
          </button>
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="group inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)] transition-all duration-200 active:scale-95 disabled:opacity-70 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#38BDF8] transition-transform duration-300 ${
                refreshing ? 'animate-spin' : 'group-hover:rotate-45'
              }`}
            />
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center gap-2 ${
            statusMsg.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-400'
          }`}
        >
          {statusMsg.type === 'success' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          <span>{statusMsg.text}</span>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex items-center gap-1.5 p-1.5 rounded-2xl bg-[var(--bg-secondary)] border border-[var(--border-default)] overflow-x-auto">
        {visibleTabs.map((t) => {
          const Icon = t.icon;
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap cursor-pointer ${
                active ? 'bg-[#2563EB] text-white' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* OVERVIEW & ANALYTICS */}
      {(tab === 'overview' || tab === 'analytics') && overview && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'today', label: 'Today' },
                  { id: 'yesterday', label: 'Yesterday' },
                  { id: '7d', label: 'Last 7 Days' },
                  { id: '30d', label: 'Last 30 Days' },
                  { id: 'all', label: 'All Time' },
                  { id: 'custom', label: 'Custom Range' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setDateRange(opt.id)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    dateRange === opt.id
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {dateRange === 'custom' && (
              <div className="flex items-center gap-2 text-xs">
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="px-2 py-1 rounded-lg bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
                />
                <span className="text-[var(--text-muted)]">to</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="px-2 py-1 rounded-lg bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { label: 'Total Users', val: overview.users.total, sub: `${overview.users.onlineNow} online now · ${overview.users.freeUsers} Free` },
              {
                label: 'Pro & Pro Plus',
                val: overview.users.proUsers,
                sub: `${overview.users.proMonthlyUsers ?? 0} Pro · ${overview.users.proYearlyUsers ?? 0} Pro Plus`,
              },
              {
                label: 'Verified Revenue',
                val: `₹${(overview.payments.totalRevenueInrPaise / 100).toLocaleString('en-IN')}`,
                sub: `${overview.payments.verifiedCapturedCount} captured · ${overview.payments.failedCount ?? 0} failed · ${overview.payments.refundedCount ?? 0} refunded`,
              },
              {
                label: 'AI Requests',
                val: overview.activity.aiRequests,
                sub: `Avg ${overview.activity.avgLatencyMs ?? 0}ms · ${overview.activity.resumeAnalyses} resumes · ${overview.activity.mockInterviews} interviews`,
              },
            ].map((card) => (
              <div key={card.label} className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
                <div className="text-[11px] text-[var(--text-muted)]">{card.label}</div>
                <div className="text-2xl font-bold text-[var(--text-primary)] mt-1">{card.val}</div>
                <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{card.sub}</div>
              </div>
            ))}
          </div>
          {(overview.payments.testRevenueInrPaise > 0 || overview.payments.liveRevenueInrPaise > 0) && (
            <div className="text-[11px] text-[var(--text-muted)] px-1">
              Revenue breakdown — Live: <strong>₹{((overview.payments.liveRevenueInrPaise || 0) / 100).toLocaleString('en-IN')}</strong> · Test-mode: <strong>₹{((overview.payments.testRevenueInrPaise || 0) / 100).toLocaleString('en-IN')}</strong>
            </div>
          )}
        </div>
      )}

      {/* USERS */}
      {tab === 'users' && (
        <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
          <div className="flex flex-wrap gap-3 items-center justify-between">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search by email, name or ID..."
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none"
              />
            </div>
            <select
              value={userTier}
              onChange={(e) => setUserTier(e.target.value as 'all' | 'free' | 'pro')}
              className="px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
            >
              <option value="all">All Tiers</option>
              <option value="free">Free</option>
              <option value="pro">Pro</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[var(--border-default)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3">User</th>
                  <th className="py-2 pr-3">Role / Tier</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-default)]">
                {usersData.users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold text-[var(--text-primary)]">{u.name}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{u.email}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      {u.role} · {u.entitlement?.isPro ? 'PRO' : 'Free'}
                    </td>
                    <td className="py-2.5 pr-3 capitalize">{u.accountStatus}</td>
                    <td className="py-2.5 flex items-center gap-2">
                      {u.role !== 'SUPER_ADMIN' && (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              handleToggleUserStatus(u.id, u.accountStatus === 'suspended' ? 'active' : 'suspended')
                            }
                            className="px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[11px] cursor-pointer"
                          >
                            {u.accountStatus === 'suspended' ? 'Reactivate' : 'Suspend'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRevokeUserSessions(u.id)}
                            className="px-2.5 py-1 rounded-lg bg-rose-500/10 text-rose-400 text-[11px] cursor-pointer"
                          >
                            Revoke Sessions
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ADMIN MANAGEMENT (MAIN SUPER ADMIN ONLY) */}
      {tab === 'admins' && adminMe?.isMainSuperAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form onSubmit={handleInviteAdmin} className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
            <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#38BDF8]" /> Invite Secondary Administrator
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <input
                type="text"
                required
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                placeholder="Full Name"
                className="px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-[var(--text-primary)]"
              />
              <input
                type="email"
                required
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="admin@company.com"
                className="px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-[var(--text-primary)]"
              />
            </div>
            <input
              type="text"
              value={inviteTitle}
              onChange={(e) => setInviteTitle(e.target.value)}
              placeholder="Title (e.g. Support & Operations Admin)"
              className="w-full px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
            />
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[var(--text-primary)]">Granular Permissions</div>
              <div className="flex flex-wrap gap-1.5">
                {ALL_PERMISSIONS.map((perm) => {
                  const active = invitePerms.includes(perm);
                  return (
                    <button
                      key={perm}
                      type="button"
                      onClick={() =>
                        setInvitePerms((prev) =>
                          prev.includes(perm) ? prev.filter((p) => p !== perm) : [...prev, perm]
                        )
                      }
                      className={`px-2.5 py-1 rounded-full text-[11px] border cursor-pointer ${
                        active
                          ? 'bg-[#2563EB]/15 border-[#2563EB] text-[#38BDF8]'
                          : 'bg-[var(--bg-secondary)] border-[var(--border-default)] text-[var(--text-muted)]'
                      }`}
                    >
                      {perm}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[var(--border-default)] text-xs">
              <div className="flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                <input
                  type="password"
                  required
                  value={superPassword}
                  onChange={(e) => setSuperPassword(e.target.value)}
                  placeholder="Current Super Admin Password"
                  className="w-full px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-[var(--text-primary)]"
                />
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="6-digit Email OTP"
                  className="w-full px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-[var(--text-primary)]"
                />
                <button
                  type="button"
                  onClick={handleRequestOtp}
                  disabled={otpSending}
                  className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[11px] font-semibold shrink-0 cursor-pointer"
                >
                  {otpSending ? 'Sending...' : 'Send OTP'}
                </button>
              </div>
            </div>

            {createdActivationUrl && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-300 break-all">
                Single-Use Activation Link: <code>{createdActivationUrl}</code>
              </div>
            )}

            <button
              type="submit"
              disabled={inviting}
              className="w-full py-2.5 rounded-xl bg-[#2563EB] text-white text-xs font-bold cursor-pointer"
            >
              {inviting ? 'Creating Invitation...' : 'Create Secondary Admin Invitation'}
            </button>
          </form>

          <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Active Administrators</h3>
              <button
                type="button"
                onClick={async () => {
                  await apiClient.post('/api/admin/control/admins/revoke-all-sessions');
                  setStatusMsg({ type: 'success', text: 'All secondary admin sessions revoked immediately.' });
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/10 text-rose-400 text-[11px] font-semibold cursor-pointer"
              >
                <LogOut className="w-3 h-3" /> Revoke Secondary Sessions
              </button>
            </div>
            <div className="space-y-2 text-xs">
              {adminsList.admins.map((a) => (
                <div key={a.id} className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-[var(--text-primary)]">{a.user.email}</span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#2563EB]/15 text-[#38BDF8] font-bold">
                      {a.level}
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Status: {a.status} · Permissions:{' '}
                    {a.level === 'MAIN_SUPER_ADMIN'
                      ? 'ALL (*)'
                      : (a.permissions || []).map((p: any) => p.permission).join(', ') || 'None'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* OTHER TABS */}
      {(tab === 'sessions' || tab === 'billing' || tab === 'monitoring' || tab === 'audit' || tab === 'settings') && (
        <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] text-xs text-[var(--text-secondary)] space-y-3">
          {tab === 'sessions' && (
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)] mb-2">
                Live Online Users ({liveSessions.onlineUsers.length}) · Active Sessions ({liveSessions.activeSessions.length})
              </h3>
              <p className="text-[var(--text-muted)]">Real-time presence heartbeat &amp; JWT refresh token registry.</p>
            </div>
          )}
          {tab === 'billing' && (
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)] mb-2">
                Subscriptions ({billingData.subscriptions.length}) · Razorpay Payments ({billingData.payments.length})
              </h3>
              <p className="text-[var(--text-muted)]">Verified Razorpay orders, captures, refunds, and active entitlements.</p>
            </div>
          )}
          {tab === 'monitoring' && (
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Service Health</h3>
              <div>
                Database: <strong>{monitoring?.health?.database || 'unknown'}</strong> · Redis:{' '}
                <strong>{monitoring?.health?.redis || 'unknown'}</strong> · AI Service:{' '}
                <strong>{monitoring?.health?.aiService || 'unknown'}</strong>
              </div>
            </div>
          )}
          {tab === 'audit' && (
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Immutable Admin Audit Logs ({auditLogs.length})</h3>
              {auditLogs.map((log) => (
                <div key={log.id} className="p-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <strong>{log.action}</strong> by {log.actorEmail} ({log.actorLevel}) · {log.outcome} ·{' '}
                  {new Date(log.createdAt).toLocaleString()}
                </div>
              ))}
            </div>
          )}
          {tab === 'settings' && (
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Platform Security Policies</h3>
              <p>
                Main Super Admin: <strong>yashashyashash1@gmail.com</strong> (immutable). Secondary admin creation requires
                password re-authentication + 6-digit email OTP.
              </p>
              <Link href="/admin/ai-providers" className="inline-flex text-[#38BDF8] font-semibold">
                Configure AI Providers &rarr;
              </Link>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function AdminControlCenterPage() {
  return (
    <ProtectedRoute>
      <DashboardShell
        title="Super Admin Control Center"
        subtitle="Exclusive Main Super Admin governance, RBAC, live sessions, Razorpay billing, and immutable audit logs"
      >
        <AdminControlCenterInner />
      </DashboardShell>
    </ProtectedRoute>
  );
}
