'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Lock,
  LogOut,
  Search,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  UserPlus,
  Copy,
  Check,
  Eye,
  EyeOff,
  Sparkles,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Users,
  Loader2,
  Ban,
  Trash2,
  Sliders,
  KeyRound,
} from 'lucide-react';
import { SixDigitOtpInput } from './SixDigitOtpInput';
import { apiClient } from '@/lib/apiClient';

const PERMISSION_META: Array<{ id: string; label: string; group: string }> = [
  { id: 'overview.read', label: 'View Overview', group: 'Core' },
  { id: 'users.read', label: 'View Users', group: 'Users' },
  { id: 'users.manage', label: 'Manage Users', group: 'Users' },
  { id: 'sessions.manage', label: 'Revoke Sessions', group: 'Security' },
  { id: 'subscriptions.read', label: 'View Billing', group: 'Billing' },
  { id: 'subscriptions.manage', label: 'Manage Billing', group: 'Billing' },
  { id: 'analytics.read', label: 'View Analytics', group: 'Insights' },
  { id: 'monitoring.read', label: 'System Health', group: 'Insights' },
  { id: 'audit.read', label: 'Audit Logs', group: 'Governance' },
  { id: 'settings.manage', label: 'Settings', group: 'Governance' },
];

const ROLE_PRESETS: Array<{ label: string; perms: string[] }> = [
  { label: 'Read-Only Viewer', perms: ['overview.read', 'users.read', 'analytics.read', 'monitoring.read'] },
  { label: 'Support & Users', perms: ['overview.read', 'users.read', 'users.manage', 'sessions.manage'] },
  { label: 'Billing Ops', perms: ['overview.read', 'users.read', 'subscriptions.read', 'subscriptions.manage'] },
  { label: 'Full Operations', perms: PERMISSION_META.map((p) => p.id) },
];

export function AdminsSection({
  adminsList,
  inviteEmail,
  inviteName,
  inviteTitle,
  invitePerms,
  superPassword,
  otpCode,
  inviting,
  createdActivationUrl,
  generatedPassword,
  onInviteEmailChange,
  onInviteNameChange,
  onInviteTitleChange,
  onTogglePerm,
  onApplyPreset,
  onSuperPasswordChange,
  onOtpCodeChange,
  onRequestOtp,
  onSubmitInvite,
  onCreateDirect,
  onUpdatePermissions,
  onSetAdminStatus,
  onDeleteAdmin,
  onRevokeAllSecondary,
}: {
  adminsList: { admins: any[]; pendingInvitations: any[] };
  inviteEmail: string;
  inviteName: string;
  inviteTitle: string;
  invitePerms: string[];
  superPassword: string;
  otpCode: string;
  inviting: boolean;
  createdActivationUrl: string | null;
  generatedPassword: string | null;
  onInviteEmailChange: (v: string) => void;
  onInviteNameChange: (v: string) => void;
  onInviteTitleChange: (v: string) => void;
  onTogglePerm: (p: string) => void;
  onApplyPreset: (perms: string[]) => void;
  onSuperPasswordChange: (v: string) => void;
  onOtpCodeChange: (v: string) => void;
  onRequestOtp: () => Promise<{ ok: boolean; expiresAt?: string; cooldownSeconds?: number; error?: string }>;
  onSubmitInvite: (e: React.FormEvent) => void;
  onCreateDirect: (e: React.FormEvent) => void;
  onUpdatePermissions: (userId: string, permissions: string[]) => Promise<void>;
  onSetAdminStatus: (userId: string, status: 'active' | 'suspended' | 'revoked') => Promise<void>;
  onDeleteAdmin: (userId: string) => Promise<void>;
  onRevokeAllSecondary: () => Promise<void> | void;
}) {
  const [createMode, setCreateMode] = useState<'direct' | 'invite'>('direct');
  const [showPassword, setShowPassword] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [revokingAll, setRevokingAll] = useState(false);

  const [editingPermsAdmin, setEditingPermsAdmin] = useState<any | null>(null);
  const [editingPerms, setEditingPerms] = useState<string[]>([]);
  const [confirmAdminAction, setConfirmAdminAction] = useState<{
    type: 'suspend' | 'activate' | 'revoke' | 'delete';
    admin: any;
  } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const copyText = async (text: string) => {
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 2000);
  };

  const [resetPwResult, setResetPwResult] = useState<{ email: string; password: string } | null>(null);
  const [actionBusyUserId, setActionBusyUserId] = useState<string | null>(null);

  const handleResetSecondaryPassword = async (adminUserId: string, email: string) => {
    setActionBusyUserId(adminUserId);
    try {
      const res = await apiClient.post(`/api/admin/control/admins/${encodeURIComponent(adminUserId)}/reset-password`);
      const pw = res.data?.data?.generatedPassword as string | undefined;
      if (pw) {
        setResetPwResult({ email, password: pw });
      }
    } catch {
      /* handled by global interceptor / toast */
    } finally {
      setActionBusyUserId(null);
    }
  };

  const handleToggleSecondaryLock = async (adminUserId: string, currentlyLocked: boolean) => {
    setActionBusyUserId(adminUserId);
    try {
      await apiClient.post(
        `/api/admin/control/admins/${encodeURIComponent(adminUserId)}/${currentlyLocked ? 'unlock' : 'lock'}`
      );
    } catch {
      /* ignore */
    } finally {
      setActionBusyUserId(null);
    }
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Top Summary Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center gap-3.5">
          <div className="p-2.5 rounded-xl bg-[#2563EB]/10 text-[#2563EB]">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] text-[var(--text-muted)]">Active Administrators</div>
            <div className="text-lg font-bold text-[var(--text-primary)]">{adminsList.admins.length}</div>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center gap-3.5">
          <div className="p-2.5 rounded-xl bg-amber-500/10 text-amber-500">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] text-[var(--text-muted)]">Pending Invitations</div>
            <div className="text-lg font-bold text-[var(--text-primary)]">{adminsList.pendingInvitations.length}</div>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-500">
              <LogOut className="w-5 h-5" />
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-muted)]">Emergency Control</div>
              <div className="text-xs font-semibold text-[var(--text-primary)]">Secondary Sessions</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setConfirmRevokeAll(true)}
            className="px-3 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-500 text-[11px] font-semibold hover:bg-rose-500/20 transition-all active:scale-95 cursor-pointer"
          >
            Revoke All
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Guided Secondary Admin Creation / Invitation */}
        <form
          onSubmit={createMode === 'direct' ? onCreateDirect : onSubmitInvite}
          className="xl:col-span-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] overflow-hidden shadow-sm"
        >
          <div className="h-1 w-full bg-gradient-to-r from-[#2563EB] via-[#38BDF8] to-indigo-500" />
          <div className="p-6 space-y-5">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-[#2563EB]/10 border border-[#2563EB]/25 text-[#2563EB]">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-[var(--text-primary)]">Create Secondary Admin</h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    Protected by Super Admin password + fresh 6-digit email OTP.
                  </p>
                </div>
              </div>

              <div className="inline-flex p-1 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setCreateMode('direct')}
                  className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                    createMode === 'direct' ? 'bg-[#2563EB] text-white' : 'text-[var(--text-muted)]'
                  }`}
                >
                  Auto-Password
                </button>
                <button
                  type="button"
                  onClick={() => setCreateMode('invite')}
                  className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer ${
                    createMode === 'invite' ? 'bg-[#2563EB] text-white' : 'text-[var(--text-muted)]'
                  }`}
                >
                  Invite Link
                </button>
              </div>
            </div>

            {/* Step 1: Identity */}
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
                <span className="w-5 h-5 rounded-full bg-[#2563EB] text-white text-[10px] flex items-center justify-center">
                  1
                </span>
                Administrator Details
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[var(--text-muted)]">Work Email</label>
                  <input
                    type="email"
                    required
                    placeholder="admin@company.com"
                    value={inviteEmail}
                    onChange={(e) => onInviteEmailChange(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[var(--text-muted)]">Full Name</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Priya Sharma"
                    value={inviteName}
                    onChange={(e) => onInviteNameChange(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[var(--text-muted)]">Assigned Role Title</label>
                <input
                  type="text"
                  placeholder="e.g. Operations & Support Admin"
                  value={inviteTitle}
                  onChange={(e) => onInviteTitleChange(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            {/* Step 2: Role Presets & Granular Permissions */}
            <div className="space-y-3 pt-4 border-t border-[var(--border-default)]">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
                  <span className="w-5 h-5 rounded-full bg-[#2563EB] text-white text-[10px] flex items-center justify-center">
                    2
                  </span>
                  Access Permissions ({invitePerms.length} selected)
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {ROLE_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => onApplyPreset(preset.perms)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[10px] font-semibold text-[var(--text-secondary)] hover:text-[#2563EB] hover:border-[#2563EB]/40 transition-all cursor-pointer"
                    >
                      <Sparkles className="w-2.5 h-2.5" />
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                {PERMISSION_META.map((p) => {
                  const checked = invitePerms.includes(p.id);
                  const [resetPwResult, setResetPwResult] = useState<{ email: string; password: string } | null>(null);
  const [actionBusyUserId, setActionBusyUserId] = useState<string | null>(null);

  const handleResetSecondaryPassword = async (adminUserId: string, email: string) => {
    setActionBusyUserId(adminUserId);
    try {
      const res = await apiClient.post(`/api/admin/control/admins/${encodeURIComponent(adminUserId)}/reset-password`);
      const pw = res.data?.data?.generatedPassword as string | undefined;
      if (pw) {
        setResetPwResult({ email, password: pw });
      }
    } catch {
      /* handled by global interceptor / toast */
    } finally {
      setActionBusyUserId(null);
    }
  };

  const handleToggleSecondaryLock = async (adminUserId: string, currentlyLocked: boolean) => {
    setActionBusyUserId(adminUserId);
    try {
      await apiClient.post(
        `/api/admin/control/admins/${encodeURIComponent(adminUserId)}/${currentlyLocked ? 'unlock' : 'lock'}`
      );
    } catch {
      /* ignore */
    } finally {
      setActionBusyUserId(null);
    }
  };

  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => onTogglePerm(p.id)}
                      className={`p-2.5 rounded-xl border text-left transition-all duration-150 cursor-pointer flex items-center justify-between gap-2 ${
                        checked
                          ? 'bg-[#2563EB]/10 border-[#2563EB]/40 text-[#2563EB]'
                          : 'bg-[var(--bg-secondary)] border-[var(--border-default)] text-[var(--text-secondary)] hover:border-[#2563EB]/25'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold truncate">{p.label}</div>
                        <div className="text-[9px] font-mono opacity-75 truncate">{p.id}</div>
                      </div>
                      <span
                        className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 ${
                          checked ? 'bg-[#2563EB] text-white' : 'border border-[var(--border-default)]'
                        }`}
                      >
                        {checked && <Check className="w-2.5 h-2.5" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 3: Super Admin Verification */}
            <div className="space-y-4 pt-4 border-t border-[var(--border-default)]">
              <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
                <span className="w-5 h-5 rounded-full bg-[#2563EB] text-white text-[10px] flex items-center justify-center">
                  3
                </span>
                Super Admin Verification
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[var(--text-muted)]">Your Super Admin Password</label>
                <div className="relative">
                  <Lock className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    placeholder="Enter current password"
                    value={superPassword}
                    onChange={(e) => onSuperPasswordChange(e.target.value)}
                    className="w-full pl-9 pr-9 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <SixDigitOtpInput value={otpCode} onChange={onOtpCodeChange} onRequestOtp={onRequestOtp} />
            </div>

            {generatedPassword && (
              <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-500">
                    <KeyRound className="w-4 h-4" /> Generated One-Time Admin Password
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText(generatedPassword)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-500 text-[11px] font-semibold cursor-pointer hover:bg-emerald-500/25"
                  >
                    {copiedSecret ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedSecret ? 'Copied' : 'Copy Password'}
                  </button>
                </div>
                <code className="block text-xs font-mono font-bold text-[var(--text-primary)] bg-[var(--bg-card)] p-2.5 rounded-lg border border-emerald-500/20">
                  {generatedPassword}
                </code>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Copy this password now—it is never stored in plain text and cannot be viewed again.
                </p>
              </div>
            )}

            {createdActivationUrl && (
              <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2 animate-fade-in">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-500">
                    <CheckCircle2 className="w-4 h-4" /> Single-Use Activation Link Created
                  </span>
                  <button
                    type="button"
                    onClick={() => void copyText(createdActivationUrl)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-500 text-[11px] font-semibold cursor-pointer hover:bg-emerald-500/25"
                  >
                    {copiedSecret ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedSecret ? 'Copied' : 'Copy Link'}
                  </button>
                </div>
                <code className="block text-[11px] text-[var(--text-primary)] break-all bg-[var(--bg-card)] p-2 rounded-lg border border-emerald-500/20">
                  {createdActivationUrl}
                </code>
              </div>
            )}

            <button
              type="submit"
              disabled={inviting || invitePerms.length === 0 || otpCode.length !== 6}
              className="w-full py-3 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold shadow-md shadow-[#2563EB]/20 transition-all duration-150 cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              {inviting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Processing...
                </>
              ) : createMode === 'direct' ? (
                <>
                  <KeyRound className="w-4 h-4" /> Create Admin &amp; Generate Password
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" /> Send Single-Use Activation Invite
                </>
              )}
            </button>
          </div>
        </form>

        {/* Right: Active Administrators & Pending Invitations */}
        <div className="xl:col-span-6 space-y-5">
          <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-default)]">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#2563EB]" />
                <h3 className="text-sm font-bold text-[var(--text-primary)]">Administrator Directory</h3>
              </div>
              <span className="text-[11px] text-[var(--text-muted)]">{adminsList.admins.length} accounts</span>
            </div>

            <div className="space-y-3">
              {adminsList.admins.map((a) => {
                const isMain = a.level === 'MAIN_SUPER_ADMIN';
                const permsList: string[] = (a.permissions || []).map((p: any) => p.permission);
                const [resetPwResult, setResetPwResult] = useState<{ email: string; password: string } | null>(null);
  const [actionBusyUserId, setActionBusyUserId] = useState<string | null>(null);

  const handleResetSecondaryPassword = async (adminUserId: string, email: string) => {
    setActionBusyUserId(adminUserId);
    try {
      const res = await apiClient.post(`/api/admin/control/admins/${encodeURIComponent(adminUserId)}/reset-password`);
      const pw = res.data?.data?.generatedPassword as string | undefined;
      if (pw) {
        setResetPwResult({ email, password: pw });
      }
    } catch {
      /* handled by global interceptor / toast */
    } finally {
      setActionBusyUserId(null);
    }
  };

  const handleToggleSecondaryLock = async (adminUserId: string, currentlyLocked: boolean) => {
    setActionBusyUserId(adminUserId);
    try {
      await apiClient.post(
        `/api/admin/control/admins/${encodeURIComponent(adminUserId)}/${currentlyLocked ? 'unlock' : 'lock'}`
      );
    } catch {
      /* ignore */
    } finally {
      setActionBusyUserId(null);
    }
  };

  return (
                  <div
                    key={a.id}
                    className="p-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-2.5 transition-all hover:border-[#2563EB]/30"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-[var(--text-primary)] truncate">
                            {a.user?.name || a.user?.email}
                          </span>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-full font-bold border ${
                              isMain
                                ? 'bg-[#2563EB]/10 text-[#2563EB] border-[#2563EB]/25'
                                : 'bg-purple-500/10 text-purple-500 border-purple-500/25'
                            }`}
                          >
                            {isMain ? 'Main Super Admin' : a.title || 'Secondary Admin'}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                              a.status === 'active'
                                ? 'bg-emerald-500/10 text-emerald-500'
                                : 'bg-rose-500/10 text-rose-500'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                a.status === 'active' ? 'bg-emerald-500' : 'bg-rose-500'
                              }`}
                            />
                            {a.status}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate mt-0.5">{a.user?.email}</div>
                      </div>

                      {!isMain && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            title="Reset Secondary Admin Password"
                            disabled={actionBusyUserId === a.userId}
                            onClick={() => handleResetSecondaryPassword(a.userId, a.user?.email || '')}
                            className="p-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] text-indigo-500 hover:bg-indigo-500/10 cursor-pointer disabled:opacity-50"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title={a.sessionLockedAt ? 'Unlock admin session' : 'Lock admin session'}
                            disabled={actionBusyUserId === a.userId}
                            onClick={() => handleToggleSecondaryLock(a.userId, Boolean(a.sessionLockedAt))}
                            className={`p-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] cursor-pointer disabled:opacity-50 ${
                              a.sessionLockedAt ? 'text-emerald-500 hover:bg-emerald-500/10' : 'text-amber-500 hover:bg-amber-500/10'
                            }`}
                          >
                            <Lock className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Edit permissions"
                            onClick={() => {
                              setEditingPermsAdmin(a);
                              setEditingPerms(permsList);
                            }}
                            className="p-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[#2563EB] cursor-pointer"
                          >
                            <Sliders className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            title={a.status === 'active' ? 'Suspend admin' : 'Activate admin'}
                            onClick={() =>
                              setConfirmAdminAction({
                                type: a.status === 'active' ? 'suspend' : 'activate',
                                admin: a,
                              })
                            }
                            className="p-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] text-amber-500 hover:bg-amber-500/10 cursor-pointer"
                          >
                            {a.status === 'active' ? <Ban className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            title="Permanently remove admin"
                            onClick={() => setConfirmAdminAction({ type: 'delete', admin: a })}
                            className="p-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[10px] text-[var(--text-muted)]">
                      <div>Created: {new Date(a.createdAt).toLocaleDateString()}</div>
                      <div>
                        Last Login:{' '}
                        {a.user?.lastLoginAt ? new Date(a.user.lastLoginAt).toLocaleString() : 'Never logged in'}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1 pt-1">
                      {isMain ? (
                        <span className="px-2 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-default)] text-[10px] font-mono text-[#2563EB]">
                          ALL PERMISSIONS (*)
                        </span>
                      ) : permsList.length > 0 ? (
                        permsList.map((perm) => (
                          <span
                            key={perm}
                            className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border-default)] text-[10px] font-mono text-[var(--text-secondary)]"
                          >
                            {perm}
                          </span>
                        ))
                      ) : (
                        <span className="text-[10px] text-[var(--text-muted)]">No permissions assigned</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border-default)]">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Pending Invitations</h3>
              <span className="text-[11px] text-[var(--text-muted)]">{adminsList.pendingInvitations.length}</span>
            </div>
            {adminsList.pendingInvitations.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-3 text-center">No pending admin invitations.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {adminsList.pendingInvitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--text-primary)] truncate">{inv.name}</div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate">{inv.email}</div>
                    </div>
                    <span className="text-[10px] text-amber-500 font-semibold shrink-0">
                      Expires {new Date(inv.expiresAt).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Reset Password Result Modal */}
      {resetPwResult && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-6 space-y-4 shadow-2xl animate-fade-in">
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              Temporary Password Generated · {resetPwResult.email}
            </h3>
            <p className="text-xs text-[var(--text-muted)]">
              Copy and share this password securely. It will not be shown again and the user will be prompted to change it on next login.
            </p>
            <div className="flex items-center gap-2 p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] font-mono text-xs text-[var(--text-primary)]">
              <span className="flex-1 truncate">{resetPwResult.password}</span>
              <button
                type="button"
                onClick={() => copyText(resetPwResult.password)}
                className="px-2.5 py-1 rounded-lg bg-[#2563EB] text-white text-[11px] font-semibold cursor-pointer flex items-center gap-1"
              >
                {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedSecret ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setResetPwResult(null)}
                className="px-4 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Permissions Modal */}
      {editingPermsAdmin && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-6 space-y-4 shadow-2xl animate-fade-in">
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              Update Permissions · {editingPermsAdmin.user?.email}
            </h3>
            <div className="grid grid-cols-2 gap-2">
              {PERMISSION_META.map((p) => {
                const checked = editingPerms.includes(p.id);
                const [resetPwResult, setResetPwResult] = useState<{ email: string; password: string } | null>(null);
  const [actionBusyUserId, setActionBusyUserId] = useState<string | null>(null);

  const handleResetSecondaryPassword = async (adminUserId: string, email: string) => {
    setActionBusyUserId(adminUserId);
    try {
      const res = await apiClient.post(`/api/admin/control/admins/${encodeURIComponent(adminUserId)}/reset-password`);
      const pw = res.data?.data?.generatedPassword as string | undefined;
      if (pw) {
        setResetPwResult({ email, password: pw });
      }
    } catch {
      /* handled by global interceptor / toast */
    } finally {
      setActionBusyUserId(null);
    }
  };

  const handleToggleSecondaryLock = async (adminUserId: string, currentlyLocked: boolean) => {
    setActionBusyUserId(adminUserId);
    try {
      await apiClient.post(
        `/api/admin/control/admins/${encodeURIComponent(adminUserId)}/${currentlyLocked ? 'unlock' : 'lock'}`
      );
    } catch {
      /* ignore */
    } finally {
      setActionBusyUserId(null);
    }
  };

  return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      setEditingPerms((prev) =>
                        prev.includes(p.id) ? prev.filter((x) => x !== p.id) : [...prev, p.id]
                      )
                    }
                    className={`p-2 rounded-xl border text-left text-[11px] cursor-pointer flex items-center justify-between ${
                      checked
                        ? 'bg-[#2563EB]/10 border-[#2563EB]/40 text-[#2563EB] font-semibold'
                        : 'bg-[var(--bg-secondary)] border-[var(--border-default)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <span className="truncate">{p.label}</span>
                    {checked && <Check className="w-3 h-3 shrink-0" />}
                  </button>
                );
              })}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setEditingPermsAdmin(null)}
                className="px-3.5 py-2 rounded-xl border border-[var(--border-default)] text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={async () => {
                  setActionBusy(true);
                  try {
                    await onUpdatePermissions(editingPermsAdmin.userId, editingPerms);
                    setEditingPermsAdmin(null);
                  } finally {
                    setActionBusy(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold cursor-pointer"
              >
                {actionBusy ? 'Saving...' : 'Save Permissions'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Admin Status / Removal */}
      {confirmAdminAction && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-6 space-y-4 shadow-2xl animate-fade-in">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-500 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  {confirmAdminAction.type === 'delete'
                    ? 'Permanently Remove Secondary Admin?'
                    : confirmAdminAction.type === 'suspend'
                    ? 'Suspend Secondary Admin?'
                    : 'Reactivate Secondary Admin?'}
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-1">
                  Target: <strong>{confirmAdminAction.admin.user?.email}</strong>
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setConfirmAdminAction(null)}
                className="px-3.5 py-2 rounded-xl border border-[var(--border-default)] text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={async () => {
                  setActionBusy(true);
                  try {
                    if (confirmAdminAction.type === 'delete') {
                      await onDeleteAdmin(confirmAdminAction.admin.userId);
                    } else if (confirmAdminAction.type === 'suspend') {
                      await onSetAdminStatus(confirmAdminAction.admin.userId, 'suspended');
                    } else {
                      await onSetAdminStatus(confirmAdminAction.admin.userId, 'active');
                    }
                    setConfirmAdminAction(null);
                  } finally {
                    setActionBusy(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer"
              >
                {actionBusy ? 'Applying...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal for Revoking All Secondary Sessions */}
      {confirmRevokeAll && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-6 space-y-4 shadow-2xl animate-fade-in">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/10 text-rose-500 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[var(--text-primary)]">Revoke All Secondary Admin Sessions?</h3>
                <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">
                  All secondary administrators will be immediately signed out across every device. Your Main Super Admin session remains active.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={revokingAll}
                onClick={() => setConfirmRevokeAll(false)}
                className="px-3.5 py-2 rounded-xl border border-[var(--border-default)] text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={revokingAll}
                onClick={async () => {
                  setRevokingAll(true);
                  try {
                    await onRevokeAllSecondary();
                    setConfirmRevokeAll(false);
                  } finally {
                    setRevokingAll(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {revokingAll ? 'Revoking...' : 'Confirm Revoke'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function AuditLogsSection({
  logs,
  total,
  page,
  limit,
  actionFilter,
  onActionFilterChange,
  onPageChange,
}: {
  logs: any[];
  total: number;
  page: number;
  limit: number;
  actionFilter: string;
  onActionFilterChange: (v: string) => void;
  onPageChange: (p: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / limit));

  const [resetPwResult, setResetPwResult] = useState<{ email: string; password: string } | null>(null);
  const [actionBusyUserId, setActionBusyUserId] = useState<string | null>(null);

  const handleResetSecondaryPassword = async (adminUserId: string, email: string) => {
    setActionBusyUserId(adminUserId);
    try {
      const res = await apiClient.post(`/api/admin/control/admins/${encodeURIComponent(adminUserId)}/reset-password`);
      const pw = res.data?.data?.generatedPassword as string | undefined;
      if (pw) {
        setResetPwResult({ email, password: pw });
      }
    } catch {
      /* handled by global interceptor / toast */
    } finally {
      setActionBusyUserId(null);
    }
  };

  const handleToggleSecondaryLock = async (adminUserId: string, currentlyLocked: boolean) => {
    setActionBusyUserId(adminUserId);
    try {
      await apiClient.post(
        `/api/admin/control/admins/${encodeURIComponent(adminUserId)}/${currentlyLocked ? 'unlock' : 'lock'}`
      );
    } catch {
      /* ignore */
    } finally {
      setActionBusyUserId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-between gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={actionFilter}
            onChange={(e) => onActionFilterChange(e.target.value)}
            placeholder="Filter by action (e.g. user.suspended)..."
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs"
          />
        </div>
        <span className="text-xs text-[var(--text-muted)]">{total} immutable audit entries</span>
      </div>

      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] overflow-hidden">
        <div className="divide-y divide-[var(--border-default)]">
          {logs.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">No audit log entries match your filter.</div>
          ) : (
            logs.map((log) => (
              <div key={log.id} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-[var(--text-primary)]">{log.action}</div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">
                    {log.actorEmail} ({log.actorLevel}) · {log.outcome}
                    {log.targetId ? ` · Target: ${log.targetId}` : ''}
                  </div>
                </div>
                <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                  {new Date(log.createdAt).toLocaleString()}
                </span>
              </div>
            ))
          )}
        </div>

        <div className="px-4 py-3 border-t border-[var(--border-default)] flex items-center justify-between text-xs">
          <span className="text-[var(--text-muted)]">Page {page} of {totalPages}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
              className="p-1.5 rounded-lg border border-[var(--border-default)] disabled:opacity-40 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => onPageChange(page + 1)}
              className="p-1.5 rounded-lg border border-[var(--border-default)] disabled:opacity-40 cursor-pointer"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SettingsSection() {
  const [resetPwResult, setResetPwResult] = useState<{ email: string; password: string } | null>(null);
  const [actionBusyUserId, setActionBusyUserId] = useState<string | null>(null);

  const handleResetSecondaryPassword = async (adminUserId: string, email: string) => {
    setActionBusyUserId(adminUserId);
    try {
      const res = await apiClient.post(`/api/admin/control/admins/${encodeURIComponent(adminUserId)}/reset-password`);
      const pw = res.data?.data?.generatedPassword as string | undefined;
      if (pw) {
        setResetPwResult({ email, password: pw });
      }
    } catch {
      /* handled by global interceptor / toast */
    } finally {
      setActionBusyUserId(null);
    }
  };

  const handleToggleSecondaryLock = async (adminUserId: string, currentlyLocked: boolean) => {
    setActionBusyUserId(adminUserId);
    try {
      await apiClient.post(
        `/api/admin/control/admins/${encodeURIComponent(adminUserId)}/${currentlyLocked ? 'unlock' : 'lock'}`
      );
    } catch {
      /* ignore */
    } finally {
      setActionBusyUserId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
          <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
          Hierarchical Governance Policy
        </div>
        <ul className="space-y-2 text-xs text-[var(--text-secondary)] leading-relaxed">
          <li>• Permanent Main Admin: <strong>yashashyashash1@gmail.com</strong> (exclusive authority; cannot be modified, demoted, or deleted).</li>
          <li>• Every admin endpoint verifies JWT authentication + active <code>AdminContext</code> + unlocked session + RBAC permission server-side.</li>
          <li>• Secondary admin creation &amp; session unlock require Main Admin password verification + fresh 6-digit email OTP.</li>
          <li>• All user suspensions, session revocations, lock/unlock events, and role updates are recorded in <code>AdminAuditLog</code>.</li>
        </ul>
      </div>

      <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
        <div className="text-sm font-bold text-[var(--text-primary)]">AI Provider Configuration</div>
        <p className="text-xs text-[var(--text-secondary)]">
          Inspect and configure server-side AI provider routing, keys, and availability status.
        </p>
        <Link
          href="/admin/ai-providers"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8]"
        >
          Open AI Providers Console &rarr;
        </Link>
      </div>
    </div>
  );
}
