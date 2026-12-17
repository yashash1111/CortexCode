'use client';

import React from 'react';
import Link from 'next/link';
import { Lock, Mail, LogOut, Search, ChevronLeft, ChevronRight, ShieldCheck } from 'lucide-react';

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

export function AdminsSection({
  adminsList,
  inviteEmail,
  inviteName,
  inviteTitle,
  invitePerms,
  superPassword,
  otpCode,
  otpSending,
  inviting,
  createdActivationUrl,
  onInviteEmailChange,
  onInviteNameChange,
  onInviteTitleChange,
  onTogglePerm,
  onSuperPasswordChange,
  onOtpCodeChange,
  onRequestOtp,
  onSubmitInvite,
  onRevokeAllSecondary,
}: {
  adminsList: { admins: any[]; pendingInvitations: any[] };
  inviteEmail: string;
  inviteName: string;
  inviteTitle: string;
  invitePerms: string[];
  superPassword: string;
  otpCode: string;
  otpSending: boolean;
  inviting: boolean;
  createdActivationUrl: string | null;
  onInviteEmailChange: (v: string) => void;
  onInviteNameChange: (v: string) => void;
  onInviteTitleChange: (v: string) => void;
  onTogglePerm: (p: string) => void;
  onSuperPasswordChange: (v: string) => void;
  onOtpCodeChange: (v: string) => void;
  onRequestOtp: () => void;
  onSubmitInvite: (e: React.FormEvent) => void;
  onRevokeAllSecondary: () => void;
}) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      <form
        onSubmit={onSubmitInvite}
        className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3.5"
      >
        <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
          <Lock className="w-4 h-4 text-[#2563EB]" />
          Create Secondary Administrator
        </div>
        <p className="text-[11px] text-[var(--text-muted)]">
          Requires Super Admin password re-verification and 6-digit email OTP. Sends a single-use activation link.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <input
            type="email"
            required
            placeholder="Admin email"
            value={inviteEmail}
            onChange={(e) => onInviteEmailChange(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs"
          />
          <input
            type="text"
            required
            placeholder="Full name"
            value={inviteName}
            onChange={(e) => onInviteNameChange(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs"
          />
        </div>

        <input
          type="text"
          placeholder="Title (e.g. Support & Billing Admin)"
          value={inviteTitle}
          onChange={(e) => onInviteTitleChange(e.target.value)}
          className="w-full px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs"
        />

        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold text-[var(--text-secondary)]">Assigned Granular Permissions</div>
          <div className="flex flex-wrap gap-1.5">
            {ALL_PERMISSIONS.map((p) => {
              const checked = invitePerms.includes(p);
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => onTogglePerm(p)}
                  className={`px-2 py-1 rounded-lg text-[10px] font-mono border cursor-pointer ${
                    checked
                      ? 'bg-[#2563EB]/15 border-[#2563EB]/40 text-[#2563EB] font-semibold'
                      : 'bg-[var(--bg-secondary)] border-[var(--border-default)] text-[var(--text-muted)]'
                  }`}
                >
                  {p}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-[var(--border-default)]">
          <input
            type="password"
            required
            placeholder="Your Super Admin password"
            value={superPassword}
            onChange={(e) => onSuperPasswordChange(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs"
          />
          <div className="flex gap-2">
            <input
              type="text"
              required
              placeholder="6-digit OTP"
              value={otpCode}
              onChange={(e) => onOtpCodeChange(e.target.value)}
              className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs font-mono"
            />
            <button
              type="button"
              onClick={onRequestOtp}
              disabled={otpSending}
              className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[11px] font-semibold shrink-0 cursor-pointer inline-flex items-center gap-1"
            >
              <Mail className="w-3 h-3" />
              {otpSending ? 'Sending...' : 'Send OTP'}
            </button>
          </div>
        </div>

        {createdActivationUrl && (
          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-500 break-all">
            Single-Use Activation Link: <code>{createdActivationUrl}</code>
          </div>
        )}

        <button
          type="submit"
          disabled={inviting}
          className="w-full py-2.5 rounded-xl bg-[#2563EB] text-white text-xs font-bold cursor-pointer hover:bg-[#1D4ED8]"
        >
          {inviting ? 'Creating Invitation...' : 'Create Secondary Admin Invitation'}
        </button>
      </form>

      <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--text-primary)]">Active Administrators</h3>
          <button
            type="button"
            onClick={onRevokeAllSecondary}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 text-rose-500 text-[11px] font-semibold cursor-pointer hover:bg-rose-500/15"
          >
            <LogOut className="w-3 h-3" /> Revoke Secondary Sessions
          </button>
        </div>

        <div className="space-y-2 text-xs">
          {adminsList.admins.map((a) => (
            <div key={a.id} className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[var(--text-primary)] truncate">{a.user.email}</span>
                <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#2563EB]/15 text-[#2563EB] font-bold shrink-0">
                  {a.level}
                </span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Status: <strong>{a.status}</strong> · Permissions:{' '}
                {a.level === 'MAIN_SUPER_ADMIN'
                  ? 'ALL (*)'
                  : (a.permissions || []).map((p: any) => p.permission).join(', ') || 'None'}
              </div>
            </div>
          ))}
        </div>
      </div>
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
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-[var(--text-primary)]">
          <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
          Hierarchical Governance Policy
        </div>
        <ul className="space-y-2 text-xs text-[var(--text-secondary)] leading-relaxed">
          <li>• Main Super Admin: <strong>yashashyashash1@gmail.com</strong> (immutable, cannot be modified or demoted).</li>
          <li>• Every admin endpoint verifies JWT authentication + active <code>AdminContext</code> + granular RBAC permission server-side.</li>
          <li>• Secondary admin invitations require password re-verification + single-use 6-digit email OTP.</li>
          <li>• All user suspensions, session revocations, and role updates are recorded in <code>AdminAuditLog</code>.</li>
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
