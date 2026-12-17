'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  Search,
  Ban,
  CheckCircle2,
  LogOut,
  Eye,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  ShieldCheck,
  AlertTriangle,
  Users as UsersIcon,
  BadgeCheck,
  Clock,
} from 'lucide-react';
import type { AdminUserRow } from './types';

interface UsersSectionProps {
  users: AdminUserRow[];
  total: number;
  page: number;
  limit: number;
  loading: boolean;
  search: string;
  tier: string;
  status: string;
  verified: string;
  sortBy: string;
  sortOrder: 'asc' | 'desc';
  onSearchChange: (v: string) => void;
  onTierChange: (v: string) => void;
  onStatusChange: (v: string) => void;
  onVerifiedChange: (v: string) => void;
  onSortChange: (col: 'createdAt' | 'lastLoginAt' | 'name' | 'email') => void;
  onPageChange: (p: number) => void;
  onToggleStatus: (userId: string, nextStatus: 'active' | 'suspended', reason?: string) => Promise<void>;
  onRevokeSessions: (userId: string) => Promise<void>;
}

function planBadge(u: AdminUserRow) {
  if (!u.entitlement?.isPro) {
    return {
      label: 'Free',
      cls: 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border-default)]',
    };
  }
  if (u.entitlement.planCode === 'pro_yearly') {
    return {
      label: 'Pro Plus',
      cls: 'bg-amber-500/10 text-amber-500 border-amber-500/25',
    };
  }
  return {
    label: 'Pro',
    cls: 'bg-[#2563EB]/10 text-[#2563EB] border-[#2563EB]/25',
  };
}

function getInitials(name: string, email: string) {
  const src = (name || email || 'U').trim();
  const parts = src.split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

export function UsersSection({
  users,
  total,
  page,
  limit,
  loading,
  search,
  tier,
  status,
  verified,
  sortBy,
  sortOrder,
  onSearchChange,
  onTierChange,
  onStatusChange,
  onVerifiedChange,
  onSortChange,
  onPageChange,
  onToggleStatus,
  onRevokeSessions,
}: UsersSectionProps) {
  const [confirmAction, setConfirmAction] = useState<{
    type: 'suspend' | 'activate' | 'revoke';
    user: AdminUserRow;
  } | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const totalPages = Math.max(1, Math.ceil(total / limit));

  const executeConfirmedAction = async () => {
    if (!confirmAction) return;
    setActionBusy(true);
    try {
      if (confirmAction.type === 'suspend') {
        await onToggleStatus(confirmAction.user.id, 'suspended', suspendReason.trim() || undefined);
      } else if (confirmAction.type === 'activate') {
        await onToggleStatus(confirmAction.user.id, 'active');
      } else if (confirmAction.type === 'revoke') {
        await onRevokeSessions(confirmAction.user.id);
      }
      setConfirmAction(null);
      setSuspendReason('');
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Search & Filters */}
      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 flex-wrap flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search name, email, username, or ID..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <select
            value={tier}
            onChange={(e) => onTierChange(e.target.value)}
            aria-label="Filter by plan"
            className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
          >
            <option value="all">All Plans</option>
            <option value="free">Free</option>
            <option value="pro">All Paid (Pro &amp; Pro Plus)</option>
            <option value="pro_monthly">CortexCode Pro</option>
            <option value="pro_yearly">CortexCode Pro Plus</option>
          </select>

          <select
            value={status}
            onChange={(e) => onStatusChange(e.target.value)}
            aria-label="Filter by account status"
            className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>

          <select
            value={verified}
            onChange={(e) => onVerifiedChange(e.target.value)}
            aria-label="Filter by verification status"
            className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
          >
            <option value="all">All Verification</option>
            <option value="verified">Verified Email</option>
            <option value="unverified">Unverified Email</option>
          </select>
        </div>

        <div className="text-xs text-[var(--text-muted)]">
          Showing <strong className="text-[var(--text-primary)]">{users.length}</strong> of{' '}
          <strong className="text-[var(--text-primary)]">{total}</strong> verified users
        </div>
      </div>

      {/* Users Table */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-secondary)] text-[11px] text-[var(--text-muted)] border-b border-[var(--border-default)]">
              <tr>
                <th className="py-3.5 px-4 font-semibold">
                  <button
                    type="button"
                    onClick={() => onSortChange('name')}
                    className="inline-flex items-center gap-1 cursor-pointer hover:text-[var(--text-primary)]"
                  >
                    User <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3.5 px-4 font-semibold">Plan</th>
                <th className="py-3.5 px-4 font-semibold">Account Status</th>
                <th className="py-3.5 px-4 font-semibold">Usage &amp; Activity</th>
                <th className="py-3.5 px-4 font-semibold">
                  <button
                    type="button"
                    onClick={() => onSortChange('lastLoginAt')}
                    className="inline-flex items-center gap-1 cursor-pointer hover:text-[var(--text-primary)]"
                  >
                    Last Login {sortBy === 'lastLoginAt' ? `(${sortOrder})` : ''} <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3.5 px-4 font-semibold">
                  <button
                    type="button"
                    onClick={() => onSortChange('createdAt')}
                    className="inline-flex items-center gap-1 cursor-pointer hover:text-[var(--text-primary)]"
                  >
                    Joined {sortBy === 'createdAt' ? `(${sortOrder})` : ''} <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3.5 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-default)]">
              {loading && users.length === 0 ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td className="py-4 px-4">
                      <div className="h-4 w-44 rounded bg-[var(--bg-secondary)]" />
                    </td>
                    <td className="py-4 px-4">
                      <div className="h-4 w-16 rounded bg-[var(--bg-secondary)]" />
                    </td>
                    <td className="py-4 px-4">
                      <div className="h-4 w-16 rounded bg-[var(--bg-secondary)]" />
                    </td>
                    <td className="py-4 px-4">
                      <div className="h-4 w-32 rounded bg-[var(--bg-secondary)]" />
                    </td>
                    <td className="py-4 px-4">
                      <div className="h-4 w-24 rounded bg-[var(--bg-secondary)]" />
                    </td>
                    <td className="py-4 px-4">
                      <div className="h-4 w-20 rounded bg-[var(--bg-secondary)]" />
                    </td>
                    <td className="py-4 px-4" />
                  </tr>
                ))
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 px-4 text-center">
                    <UsersIcon className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-2 opacity-60" />
                    <div className="text-sm font-semibold text-[var(--text-primary)]">No registered users match these filters</div>
                    <p className="text-xs text-[var(--text-muted)] mt-1">
                      Only genuine, registered accounts are shown. Try clearing your search or filters.
                    </p>
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const plan = planBadge(u);
                  const isSuperAdmin = u.role === 'SUPER_ADMIN';
                  return (
                    <tr key={u.id} className="hover:bg-[var(--bg-secondary)]/50 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3 min-w-[220px]">
                          {u.avatarUrl ? (
                            <img
                              src={u.avatarUrl}
                              alt={u.name}
                              className="w-9 h-9 rounded-full object-cover border border-[var(--border-default)] shrink-0"
                            />
                          ) : (
                            <div className="w-9 h-9 rounded-full bg-[#2563EB]/10 border border-[#2563EB]/25 text-[#2563EB] flex items-center justify-center text-xs font-bold shrink-0">
                              {getInitials(u.name, u.email)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <Link
                                href={`/admin/users/${u.id}`}
                                className="font-semibold text-[var(--text-primary)] hover:text-[#2563EB] transition-colors truncate"
                              >
                                {u.name}
                              </Link>
                              {isSuperAdmin && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#2563EB]/10 text-[#2563EB] text-[10px] font-semibold">
                                  <ShieldCheck className="w-2.5 h-2.5" />
                                  Super Admin
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] truncate">
                              <span className="truncate">{u.email}</span>
                              {u.emailVerified ? (
                                <span className="inline-flex items-center gap-0.5 text-emerald-500 shrink-0" title="Email verified">
                                  <BadgeCheck className="w-3 h-3" />
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-0.5 text-amber-500 shrink-0" title="Email unverified">
                                  <Clock className="w-3 h-3" />
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <span className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${plan.cls}`}>
                          {plan.label}
                        </span>
                      </td>

                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                            u.accountStatus === 'active'
                              ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/25'
                              : 'bg-rose-500/10 text-rose-500 border-rose-500/25'
                          }`}
                        >
                          <span className={`w-1.5 h-1.5 rounded-full ${u.accountStatus === 'active' ? 'bg-emerald-500' : 'bg-rose-500'}`} />
                          {u.accountStatus}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-[11px] text-[var(--text-secondary)] whitespace-nowrap">
                        {u._count.conversations} chats · {u._count.documents} docs · {u._count.repositories} repos
                      </td>

                      <td className="py-3.5 px-4 text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                        {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never logged in'}
                      </td>

                      <td className="py-3.5 px-4 text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Link
                            href={`/admin/users/${u.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[11px] font-medium text-[var(--text-primary)] hover:border-[#2563EB]/40 transition-colors"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Profile
                          </Link>

                          {!isSuperAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmAction({
                                    type: u.accountStatus === 'active' ? 'suspend' : 'activate',
                                    user: u,
                                  })
                                }
                                title={u.accountStatus === 'active' ? 'Suspend account' : 'Reactivate account'}
                                className={`p-1.5 rounded-lg border cursor-pointer transition-colors ${
                                  u.accountStatus === 'active'
                                    ? 'bg-rose-500/10 border-rose-500/20 text-rose-500 hover:bg-rose-500/20'
                                    : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-500 hover:bg-emerald-500/20'
                                }`}
                              >
                                {u.accountStatus === 'active' ? (
                                  <Ban className="w-3.5 h-3.5" />
                                ) : (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                )}
                              </button>

                              <button
                                type="button"
                                onClick={() => setConfirmAction({ type: 'revoke', user: u })}
                                title="Revoke active sessions"
                                className="p-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-500 hover:bg-amber-500/20 cursor-pointer transition-colors"
                              >
                                <LogOut className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-[var(--border-default)] flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span>
            Page <strong className="text-[var(--text-primary)]">{page}</strong> of{' '}
            <strong className="text-[var(--text-primary)]">{totalPages}</strong>
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
              className="px-2.5 py-1.5 rounded-lg border border-[var(--border-default)] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => onPageChange(page + 1)}
              className="px-2.5 py-1.5 rounded-lg border border-[var(--border-default)] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Confirmation Dialog */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <div
                className={`p-2 rounded-xl shrink-0 ${
                  confirmAction.type === 'activate'
                    ? 'bg-emerald-500/10 text-emerald-500'
                    : 'bg-rose-500/10 text-rose-500'
                }`}
              >
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  {confirmAction.type === 'suspend'
                    ? 'Suspend User Account?'
                    : confirmAction.type === 'activate'
                    ? 'Reactivate User Account?'
                    : 'Revoke All Active Sessions?'}
                </h3>
                <p className="text-xs text-[var(--text-secondary)] mt-1">
                  Target: <strong>{confirmAction.user.name}</strong> ({confirmAction.user.email})
                </p>
              </div>
            </div>

            {confirmAction.type === 'suspend' && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold text-[var(--text-muted)]">
                  Suspension reason (optional, logged in audit trail)
                </label>
                <input
                  type="text"
                  value={suspendReason}
                  onChange={(e) => setSuspendReason(e.target.value)}
                  placeholder="e.g., Policy violation or abuse detected"
                  className="w-full px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
                />
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => {
                  setConfirmAction(null);
                  setSuspendReason('');
                }}
                className="px-3.5 py-2 rounded-xl border border-[var(--border-default)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void executeConfirmedAction()}
                className={`px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-60 ${
                  confirmAction.type === 'activate'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : confirmAction.type === 'revoke'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {actionBusy ? 'Applying...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
