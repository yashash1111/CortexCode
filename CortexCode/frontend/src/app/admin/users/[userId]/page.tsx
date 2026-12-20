'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { GitHubLogo } from '@/components/GitHubLogo';
import {
  ArrowLeft,
  BadgeCheck,
  Clock,
  Shield,
  ShieldAlert,
  User as UserIcon,
  GraduationCap,
  Activity,
  CreditCard,
  Lock,
  Ban,
  CheckCircle2,
  LogOut,
  Download,
  ExternalLink,
  AlertTriangle,
  Sparkles,
  FileText,
  GitBranch,
  Briefcase,
  Loader2,
} from 'lucide-react';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { apiClient } from '@/lib/apiClient';
import { AdminShell } from '@/features/admin/AdminShell';
import { UserAvatar } from '@/components/UserAvatar';
import type { AdminMe, AdminTab, AdminUserDetail } from '@/features/admin/types';

function formatInr(paise: number) {
  return `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function planLabel(u: AdminUserDetail) {
  if (!u.entitlement?.isPro) return 'Free';
  if (u.entitlement.planCode === 'pro_yearly') return 'Pro Plus';
  return 'Pro';
}

function InfoRow({ label, value, mono = false }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 py-2.5 border-b border-[var(--border-default)] last:border-b-0">
      <span className="text-xs text-[var(--text-muted)]">{label}</span>
      <span className={`text-xs font-medium text-[var(--text-primary)] ${mono ? 'font-mono break-all' : ''}`}>
        {value ?? <span className="text-[var(--text-muted)] italic font-normal">Not provided</span>}
      </span>
    </div>
  );
}

function UserProfileInner() {
  const params = useParams<{ userId: string }>();
  const router = useRouter();
  const userId = params?.userId;

  const [adminMe, setAdminMe] = useState<AdminMe | null>(null);
  const [user, setUser] = useState<AdminUserDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [confirmAction, setConfirmAction] = useState<'suspend' | 'activate' | 'revoke' | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [downloadingReceiptId, setDownloadingReceiptId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!userId) return;
    setError(null);
    try {
      const meRes = await apiClient.get('/api/admin/control/me');
      if (!meRes.data?.success || !meRes.data?.data) {
        setForbidden(true);
        return;
      }
      setAdminMe(meRes.data.data);

      const userRes = await apiClient.get(`/api/admin/control/users/${userId}`);
      if (userRes.data?.success && userRes.data?.data) {
        setUser(userRes.data.data);
        setLastUpdated(new Date());
      } else {
        setError('User profile not found.');
      }
    } catch (err: unknown) {
      const apiErr = err as { response?: { status?: number; data?: { error?: { message?: string } } } };
      const code = apiErr?.response?.status;
      if (code === 401 || code === 403) {
        setForbidden(true);
      } else {
        setError(apiErr?.response?.data?.error?.message || 'Failed to load user profile.');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadData();
    });
  }, [loadData]);

  const handleTabChange = (nextTab: AdminTab) => {
    router.push(`/admin?tab=${nextTab}`);
  };

  const executeAction = async () => {
    if (!user || !confirmAction) return;
    setActionBusy(true);
    try {
      if (confirmAction === 'suspend') {
        await apiClient.patch(`/api/admin/control/users/${user.id}/status`, {
          status: 'suspended',
          reason: suspendReason.trim() || undefined,
        });
        setStatusMsg({ type: 'success', text: 'User account suspended and active sessions revoked.' });
      } else if (confirmAction === 'activate') {
        await apiClient.patch(`/api/admin/control/users/${user.id}/status`, { status: 'active' });
        setStatusMsg({ type: 'success', text: 'User account reactivated.' });
      } else if (confirmAction === 'revoke') {
        await apiClient.post(`/api/admin/control/users/${user.id}/revoke-sessions`);
        setStatusMsg({ type: 'success', text: 'All active sessions revoked for this user.' });
      }
      setConfirmAction(null);
      setSuspendReason('');
      await loadData();
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: { message?: string } } } };
      setStatusMsg({ type: 'error', text: apiErr?.response?.data?.error?.message || 'Action failed.' });
    } finally {
      setActionBusy(false);
    }
  };

  const handleDownloadReceipt = async (paymentId: string, invoiceNumber: string) => {
    setDownloadingReceiptId(paymentId);
    try {
      const res = await apiClient.get(`/api/admin/control/payments/${paymentId}/receipt`, {
        responseType: 'blob',
      });
      const blob = new Blob([res.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${invoiceNumber}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setStatusMsg({ type: 'error', text: 'Failed to download payment receipt PDF.' });
    } finally {
      setDownloadingReceiptId(null);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--bg-primary)] flex items-center justify-center gap-2.5 text-xs text-[var(--text-muted)]">
        <Loader2 className="w-5 h-5 animate-spin text-[#2563EB]" />
        <span>Loading user profile...</span>
      </div>
    );
  }

  if (forbidden || !adminMe) {
    return (
      <div className="min-h-screen bg-[var(--bg-primary)] flex items-center justify-center p-6">
        <div className="max-w-md w-full p-6 rounded-2xl bg-[var(--bg-card)] border border-rose-500/30 text-center space-y-3">
          <ShieldAlert className="w-10 h-10 text-rose-500 mx-auto" />
          <h2 className="text-base font-bold text-[var(--text-primary)]">403 — Administrator Access Required</h2>
          <Link href="/workspace" className="inline-flex px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold">
            Return to Workspace
          </Link>
        </div>
      </div>
    );
  }

  const latestSub = user?.subscriptions?.[0] || null;
  const isSuperAdminTarget = user?.role === 'SUPER_ADMIN';

  return (
    <AdminShell
      adminMe={adminMe}
      activeTab="users"
      onTabChange={handleTabChange}
      pageTitle={user ? `User Profile · ${user.name}` : 'User Profile'}
      showDateFilter={false}
      dateRange="all"
      onDateRangeChange={() => {}}
      customFrom=""
      customTo=""
      onCustomFromChange={() => {}}
      onCustomToChange={() => {}}
      refreshing={refreshing}
      onRefresh={() => {
        setRefreshing(true);
        void loadData();
      }}
      lastUpdated={lastUpdated}
    >
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <Link
            href="/admin?tab=users"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Users
          </Link>

          {user && !isSuperAdminTarget && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmAction('revoke')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-500 text-xs font-semibold hover:bg-amber-500/20 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Revoke Sessions
              </button>
              <button
                type="button"
                onClick={() => setConfirmAction(user.accountStatus === 'active' ? 'suspend' : 'activate')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer ${
                  user.accountStatus === 'active'
                    ? 'bg-rose-500/10 border-rose-500/25 text-rose-500 hover:bg-rose-500/20'
                    : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-500 hover:bg-emerald-500/20'
                }`}
              >
                {user.accountStatus === 'active' ? (
                  <>
                    <Ban className="w-3.5 h-3.5" /> Suspend Account
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5" /> Reactivate Account
                  </>
                )}
              </button>
            </div>
          )}
        </div>

        {statusMsg && (
          <div
            className={`px-4 py-3 rounded-xl border text-xs flex items-center justify-between ${
              statusMsg.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-500'
            }`}
          >
            <span>{statusMsg.text}</span>
            <button type="button" onClick={() => setStatusMsg(null)} className="underline text-[11px] cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        {error || !user ? (
          <div className="p-8 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] text-center space-y-2">
            <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
            <div className="text-sm font-bold text-[var(--text-primary)]">{error || 'User not found'}</div>
          </div>
        ) : (
          <>
            {/* Profile Hero */}
            <div className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-center gap-4 min-w-0">
                <UserAvatar
                  avatarUrl={user.avatarUrl}
                  name={user.name}
                  email={user.email}
                  sizeClass="w-16 h-16"
                  roundedClass="rounded-2xl"
                  textClass="text-lg"
                />
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-lg font-bold text-[var(--text-primary)] truncate">{user.name}</h2>
                    <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#2563EB]/10 text-[#2563EB] border border-[#2563EB]/25">
                      {planLabel(user)}
                    </span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                        user.accountStatus === 'active'
                          ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/25'
                          : 'bg-rose-500/10 text-rose-500 border-rose-500/25'
                      }`}
                    >
                      {user.accountStatus}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)] flex-wrap">
                    <span>{user.email}</span>
                    {user.emailVerified ? (
                      <span className="inline-flex items-center gap-1 text-emerald-500 text-[11px] font-medium">
                        <BadgeCheck className="w-3.5 h-3.5" /> Verified
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-amber-500 text-[11px] font-medium">
                        <Clock className="w-3.5 h-3.5" /> Unverified
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3 text-center shrink-0">
                <div className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <div className="text-sm font-bold text-[var(--text-primary)]">{user.aiSummary.totalRequests}</div>
                  <div className="text-[10px] text-[var(--text-muted)]">AI Requests</div>
                </div>
                <div className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <div className="text-sm font-bold text-[var(--text-primary)]">{user._count.resumeAnalyses}</div>
                  <div className="text-[10px] text-[var(--text-muted)]">Resumes</div>
                </div>
                <div className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <div className="text-sm font-bold text-[var(--text-primary)]">{user._count.mockInterviewSessions}</div>
                  <div className="text-[10px] text-[var(--text-muted)]">Interviews</div>
                </div>
              </div>
            </div>

            {/* 1. Personal & 2. Academic/Professional */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-2">
                <div className="flex items-center gap-2 pb-2 border-b border-[var(--border-default)]">
                  <UserIcon className="w-4 h-4 text-[#2563EB]" />
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">Personal Information</h3>
                </div>
                <InfoRow label="Full Name" value={user.name} />
                <InfoRow label="Username" value={user.username} />
                <InfoRow label="Email Address" value={user.email} />
                <InfoRow label="Email Verification" value={user.emailVerified ? 'Verified' : 'Unverified'} />
                <InfoRow label="Phone Number" value={user.phone} />
                <InfoRow label="Location" value={user.location} />
                <InfoRow label="User ID" value={user.id} mono />
                <InfoRow label="Role" value={user.role} />
                <InfoRow label="Account Status" value={user.accountStatus} />
                {user.suspendedReason && <InfoRow label="Suspended Reason" value={user.suspendedReason} />}
                <InfoRow label="Account Created" value={new Date(user.createdAt).toLocaleString()} />
                <InfoRow
                  label="Last Login"
                  value={user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : 'Never logged in'}
                />
              </section>

              <section className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
                <div className="flex items-center gap-2 pb-2 border-b border-[var(--border-default)]">
                  <GraduationCap className="w-4 h-4 text-[#2563EB]" />
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">Academic &amp; Professional</h3>
                </div>
                <InfoRow label="Developer Role" value={user.academicAndProfessional.developerRole} />
                <InfoRow label="Experience" value={user.academicAndProfessional.yearsOfExperience} />
                <InfoRow label="College / University" value={user.academicAndProfessional.college} />
                <InfoRow
                  label="Education"
                  value={
                    user.academicAndProfessional.education
                      ? typeof user.academicAndProfessional.education === 'string'
                        ? user.academicAndProfessional.education
                        : JSON.stringify(user.academicAndProfessional.education)
                      : null
                  }
                />
                <InfoRow label="Bio" value={user.academicAndProfessional.bio} />
                <InfoRow
                  label="Skills"
                  value={
                    user.academicAndProfessional.skills.length > 0 ? (
                      <div className="flex flex-wrap gap-1 justify-end">
                        {user.academicAndProfessional.skills.map((s) => (
                          <span
                            key={s}
                            className="px-2 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[11px]"
                          >
                            {s}
                          </span>
                        ))}
                      </div>
                    ) : null
                  }
                />
                <InfoRow
                  label="Career Interests"
                  value={
                    user.academicAndProfessional.careerInterests.length > 0
                      ? user.academicAndProfessional.careerInterests.join(', ')
                      : null
                  }
                />
                <InfoRow label="Portfolio / Website" value={user.academicAndProfessional.portfolioUrl || user.academicAndProfessional.websiteUrl} />
                <InfoRow label="GitHub URL" value={user.academicAndProfessional.githubUrl} />
                <InfoRow label="LinkedIn URL" value={user.academicAndProfessional.linkedinUrl} />
              </section>
            </div>

            {/* 3. Account Activity */}
            <section className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-5">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-default)] flex-wrap">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#2563EB]" />
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">Account Activity &amp; Usage</h3>
                </div>
                <div className="text-xs text-[var(--text-muted)]">
                  Selected AI Model:{' '}
                  <strong className="text-[var(--text-primary)]">
                    {user.aiSummary.selectedModel || 'Unavailable / Not used yet'}
                  </strong>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <Sparkles className="w-3.5 h-3.5 text-[#38BDF8]" /> AI Tokens
                  </div>
                  <div className="text-base font-bold text-[var(--text-primary)] mt-1">
                    {user.aiSummary.totalTokens.toLocaleString()}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <FileText className="w-3.5 h-3.5 text-emerald-500" /> Documents
                  </div>
                  <div className="text-base font-bold text-[var(--text-primary)] mt-1">{user._count.documents}</div>
                </div>
                <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <GitBranch className="w-3.5 h-3.5 text-purple-500" /> Repositories
                  </div>
                  <div className="text-base font-bold text-[var(--text-primary)] mt-1">{user._count.repositories}</div>
                </div>
                <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <Briefcase className="w-3.5 h-3.5 text-amber-500" /> Chats
                  </div>
                  <div className="text-base font-bold text-[var(--text-primary)] mt-1">{user._count.conversations}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Resume Analyses & Mock Interviews */}
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[var(--text-primary)]">Resume Analyses ({user.resumeAnalyses.length})</h4>
                  {user.resumeAnalyses.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)] py-3">No resume analyses recorded.</p>
                  ) : (
                    <div className="space-y-2">
                      {user.resumeAnalyses.map((r) => (
                        <div key={r.id} className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-center justify-between text-xs">
                          <div className="min-w-0">
                            <div className="font-medium text-[var(--text-primary)] truncate">{r.fileName}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">{new Date(r.createdAt).toLocaleString()}</div>
                          </div>
                          <div className="text-right shrink-0 ml-2">
                            <span className="font-semibold text-[var(--text-primary)]">
                              {r.overallScore != null ? `${r.overallScore}%` : r.status}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[var(--text-primary)]">Mock Interviews ({user.mockInterviewSessions.length})</h4>
                  {user.mockInterviewSessions.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)] py-3">No mock interviews recorded.</p>
                  ) : (
                    <div className="space-y-2">
                      {user.mockInterviewSessions.map((m) => (
                        <div key={m.id} className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-center justify-between text-xs">
                          <div className="min-w-0">
                            <div className="font-medium text-[var(--text-primary)] truncate">{m.title || m.role}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">
                              {m.difficulty} · {m.interviewType} · {new Date(m.createdAt).toLocaleDateString()}
                            </div>
                          </div>
                          <div className="text-right shrink-0 ml-2 font-semibold text-[var(--text-primary)]">
                            {m.report?.overallScore != null ? `${m.report.overallScore}%` : m.status}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Documents & GitHub */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-[var(--text-primary)]">Uploaded Files ({user.documents.length})</h4>
                  {user.documents.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)] py-2">No uploaded files.</p>
                  ) : (
                    <div className="space-y-2">
                      {user.documents.map((d) => (
                        <div key={d.id} className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-center justify-between text-xs">
                          <div className="min-w-0">
                            <div className="font-medium text-[var(--text-primary)] truncate">{d.fileName}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">
                              {formatBytes(d.size)} · {d.chunkCount} chunks · {new Date(d.createdAt).toLocaleDateString()}
                            </div>
                          </div>
                          <span className="text-[11px] font-semibold text-[var(--text-secondary)] shrink-0 ml-2">{d.status}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <h4 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    <GitHubLogo className="w-3.5 h-3.5" />
                    GitHub Integration
                  </h4>
                  {!user.githubAccount ? (
                    <p className="text-xs text-[var(--text-muted)] py-2">GitHub account not connected.</p>
                  ) : (
                    <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[var(--text-primary)]">@{user.githubAccount.username}</span>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          Connected {new Date(user.githubAccount.createdAt).toLocaleDateString()}
                        </span>
                      </div>
                      {user.repositories.length > 0 && (
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          Connected repositories: {user.repositories.map((r) => r.fullName).join(', ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* 4. Subscription & Payments */}
            <section className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
              <div className="flex items-center gap-2 pb-2 border-b border-[var(--border-default)]">
                <CreditCard className="w-4 h-4 text-[#2563EB]" />
                <h3 className="text-sm font-bold text-[var(--text-primary)]">Subscription &amp; Verified Payments</h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <div className="text-[11px] text-[var(--text-muted)]">Current Plan</div>
                  <div className="text-sm font-bold text-[var(--text-primary)] mt-0.5">{planLabel(user)}</div>
                </div>
                <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <div className="text-[11px] text-[var(--text-muted)]">Subscription Status</div>
                  <div className="text-sm font-bold text-[var(--text-primary)] mt-0.5">{latestSub?.status || 'none'}</div>
                </div>
                <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <div className="text-[11px] text-[var(--text-muted)]">Purchase Date</div>
                  <div className="text-sm font-semibold text-[var(--text-primary)] mt-0.5">
                    {latestSub?.currentPeriodStart
                      ? new Date(latestSub.currentPeriodStart).toLocaleDateString()
                      : latestSub?.createdAt
                      ? new Date(latestSub.createdAt).toLocaleDateString()
                      : 'N/A'}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <div className="text-[11px] text-[var(--text-muted)]">Expiry / Renewal</div>
                  <div className="text-sm font-semibold text-[var(--text-primary)] mt-0.5">
                    {user.entitlement?.activeUntil
                      ? new Date(user.entitlement.activeUntil).toLocaleDateString()
                      : latestSub?.currentPeriodEnd
                      ? new Date(latestSub.currentPeriodEnd).toLocaleDateString()
                      : 'N/A'}
                  </div>
                </div>
              </div>

              {user.payments.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-2">No payment transactions recorded for this user.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[var(--bg-secondary)] text-[11px] text-[var(--text-muted)] border-b border-[var(--border-default)]">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">Date</th>
                        <th className="py-2.5 px-3 font-semibold">Plan</th>
                        <th className="py-2.5 px-3 font-semibold">Amount</th>
                        <th className="py-2.5 px-3 font-semibold">Order ID</th>
                        <th className="py-2.5 px-3 font-semibold">Payment ID</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                        <th className="py-2.5 px-3 font-semibold text-right">Receipt</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]">
                      {user.payments.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2.5 px-3 text-[var(--text-muted)] whitespace-nowrap">
                            {new Date(p.capturedAt || p.createdAt).toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-[var(--text-primary)]">{p.plan?.name || 'Plan'}</td>
                          <td className="py-2.5 px-3 font-semibold text-[var(--text-primary)]">{formatInr(p.amount)}</td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-secondary)]">{p.razorpayOrderId}</td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-secondary)]">{p.razorpayPaymentId || '—'}</td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                p.status === 'captured'
                                  ? 'bg-emerald-500/10 text-emerald-500'
                                  : 'bg-amber-500/10 text-amber-500'
                              }`}
                            >
                              {p.status} · {p.mode.toUpperCase()}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {p.status === 'captured' ? (
                              <button
                                type="button"
                                disabled={downloadingReceiptId === p.id}
                                onClick={() => void handleDownloadReceipt(p.id, p.invoiceNumber)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[#2563EB]/40 cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                {downloadingReceiptId === p.id ? 'Generating...' : 'PDF'}
                              </button>
                            ) : (
                              <span className="text-[11px] text-[var(--text-muted)]">Unavailable</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* 5. Security */}
            <section className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
              <div className="flex items-center gap-2 pb-2 border-b border-[var(--border-default)]">
                <Lock className="w-4 h-4 text-[#2563EB]" />
                <h3 className="text-sm font-bold text-[var(--text-primary)]">Security &amp; Authentication</h3>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <InfoRow label="Email Verified" value={user.securitySummary.emailVerified ? 'Yes' : 'No'} />
                <InfoRow
                  label="Auth Providers"
                  value={user.securitySummary.authProviders.join(', ') || 'Unavailable'}
                />
                <InfoRow label="Active Sessions" value={String(user.securitySummary.activeSessionCount)} />
                <InfoRow label="Password Reset Required" value={user.securitySummary.mustChangePassword ? 'Yes' : 'No'} />
              </div>

              {user.securityEvents.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-2">No security events recorded.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[var(--bg-secondary)] text-[11px] text-[var(--text-muted)] border-b border-[var(--border-default)]">
                      <tr>
                        <th className="py-2.5 px-3 font-semibold">Event</th>
                        <th className="py-2.5 px-3 font-semibold">Outcome</th>
                        <th className="py-2.5 px-3 font-semibold">IP Address</th>
                        <th className="py-2.5 px-3 font-semibold">Device / Browser</th>
                        <th className="py-2.5 px-3 font-semibold">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]">
                      {user.securityEvents.map((ev) => (
                        <tr key={ev.id}>
                          <td className="py-2.5 px-3 font-medium text-[var(--text-primary)]">{ev.type.replace(/_/g, ' ')}</td>
                          <td className="py-2.5 px-3">
                            <span className={ev.success ? 'text-emerald-500 font-semibold' : 'text-rose-500 font-semibold'}>
                              {ev.success ? 'Success' : 'Failed'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-[var(--text-secondary)]">{ev.ipAddress || 'Unavailable'}</td>
                          <td className="py-2.5 px-3 text-[11px] text-[var(--text-secondary)]">
                            {[ev.browser, ev.operatingSystem, ev.device].filter(Boolean).join(' · ') || 'Unavailable'}
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                            {new Date(ev.timestamp).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* Confirmation Dialog */}
      {confirmAction && user && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-rose-500/10 text-rose-500 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  {confirmAction === 'suspend'
                    ? 'Suspend User Account?'
                    : confirmAction === 'activate'
                    ? 'Reactivate User Account?'
                    : 'Revoke All Active Sessions?'}
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-1">
                  {user.name} ({user.email})
                </p>
              </div>
            </div>

            {confirmAction === 'suspend' && (
              <input
                type="text"
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
                placeholder="Reason for suspension (optional)"
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
              />
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => {
                  setConfirmAction(null);
                  setSuspendReason('');
                }}
                className="px-3.5 py-2 rounded-xl border border-[var(--border-default)] text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void executeAction()}
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                {actionBusy ? 'Applying...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminShell>
  );
}

export default function AdminUserProfilePage() {
  return (
    <ProtectedRoute>
      <UserProfileInner />
    </ProtectedRoute>
  );
}
