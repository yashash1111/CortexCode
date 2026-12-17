'use client';

import React, { useState } from 'react';
import {
  Search,
  Ban,
  CheckCircle2,
  LogOut,
  Eye,
  X,
  ChevronLeft,
  ChevronRight,
  Loader2,
  ArrowUpDown,
} from 'lucide-react';
import { apiClient } from '@/lib/apiClient';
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
  sortBy: string;
  sortOrder: 'asc' | 'desc';
  onSearchChange: (v: string) => void;
  onTierChange: (v: string) => void;
  onStatusChange: (v: string) => void;
  onSortChange: (col: 'createdAt' | 'lastLoginAt' | 'name' | 'email') => void;
  onPageChange: (p: number) => void;
  onToggleStatus: (userId: string, nextStatus: 'active' | 'suspended') => Promise<void>;
  onRevokeSessions: (userId: string) => Promise<void>;
}

function planLabel(u: AdminUserRow) {
  if (!u.entitlement?.isPro) return 'Free';
  if (u.entitlement.planCode === 'pro_yearly') return 'Pro Plus';
  return 'Pro';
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
  sortBy,
  sortOrder,
  onSearchChange,
  onTierChange,
  onStatusChange,
  onSortChange,
  onPageChange,
  onToggleStatus,
  onRevokeSessions,
}: UsersSectionProps) {
  const [detailUser, setDetailUser] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const openDetail = async (userId: string) => {
    setDetailLoading(true);
    setDetailUser({ id: userId });
    try {
      const res = await apiClient.get(`/api/admin/control/users/${userId}`);
      if (res.data?.success) setDetailUser(res.data.data);
    } catch {
      setDetailUser(null);
    } finally {
      setDetailLoading(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return (
    <div className="space-y-4">
      {/* Filters Bar */}
      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 flex-wrap flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search name, email, or user ID..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
            />
          </div>

          <select
            value={tier}
            onChange={(e) => onTierChange(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
          >
            <option value="all">All Plans</option>
            <option value="free">Free</option>
            <option value="pro">All Paid (Pro &amp; Pro Plus)</option>
            <option value="pro_monthly">CortexCode Pro (₹499)</option>
            <option value="pro_yearly">CortexCode Pro Plus (₹4,790)</option>
          </select>

          <select
            value={status}
            onChange={(e) => onStatusChange(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </select>
        </div>

        <div className="text-xs text-[var(--text-muted)]">
          Showing <strong className="text-[var(--text-primary)]">{users.length}</strong> of{' '}
          <strong className="text-[var(--text-primary)]">{total}</strong> users
        </div>
      </div>

      {/* Table */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-secondary)] text-[11px] text-[var(--text-muted)] border-b border-[var(--border-default)]">
              <tr>
                <th className="py-3 px-4 font-semibold">
                  <button type="button" onClick={() => onSortChange('name')} className="inline-flex items-center gap-1 cursor-pointer hover:text-[var(--text-primary)]">
                    User <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-4 font-semibold">Plan</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold">Activity</th>
                <th className="py-3 px-4 font-semibold">
                  <button type="button" onClick={() => onSortChange('lastLoginAt')} className="inline-flex items-center gap-1 cursor-pointer hover:text-[var(--text-primary)]">
                    Last Login {sortBy === 'lastLoginAt' ? `(${sortOrder})` : ''} <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-4 font-semibold">
                  <button type="button" onClick={() => onSortChange('createdAt')} className="inline-flex items-center gap-1 cursor-pointer hover:text-[var(--text-primary)]">
                    Joined {sortBy === 'createdAt' ? `(${sortOrder})` : ''} <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-default)]">
              {loading && users.length === 0 ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td colSpan={7} className="py-4 px-4">
                      <div className="h-4 rounded bg-[var(--bg-secondary)] w-full" />
                    </td>
                  </tr>
                ))
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[var(--text-muted)]">
                    No matching users found in PostgreSQL.
                  </td>
                </tr>
              ) : (
                users.map((u) => {
                  const pLabel = planLabel(u);
                  return (
                    <tr key={u.id} className="hover:bg-[var(--bg-secondary)]/40 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[var(--text-primary)]">{u.name || 'Unnamed User'}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{u.email}</div>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            pLabel === 'Pro Plus'
                              ? 'bg-amber-500/15 text-amber-500'
                              : pLabel === 'Pro'
                                ? 'bg-[#2563EB]/15 text-[#2563EB]'
                                : 'bg-[var(--bg-secondary)] text-[var(--text-muted)]'
                          }`}
                        >
                          {pLabel}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            u.accountStatus === 'suspended'
                              ? 'bg-rose-500/15 text-rose-500'
                              : 'bg-emerald-500/15 text-emerald-500'
                          }`}
                        >
                          {u.accountStatus}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-[11px] text-[var(--text-secondary)]">
                        {u._count.conversations} chats · {u._count.documents} docs · {u._count.resumeAnalyses} resumes
                      </td>
                      <td className="py-3 px-4 text-[11px] text-[var(--text-muted)]">
                        {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString() : 'Never'}
                      </td>
                      <td className="py-3 px-4 text-[11px] text-[var(--text-muted)]">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openDetail(u.id)}
                            className="p-1.5 rounded-lg border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                            title="Inspect User Details"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onRevokeSessions(u.id)}
                            className="p-1.5 rounded-lg border border-[var(--border-default)] text-amber-500 hover:bg-amber-500/10 cursor-pointer"
                            title="Revoke All Active Sessions"
                          >
                            <LogOut className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onToggleStatus(u.id, u.accountStatus === 'suspended' ? 'active' : 'suspended')
                            }
                            className={`p-1.5 rounded-lg border border-[var(--border-default)] cursor-pointer ${
                              u.accountStatus === 'suspended'
                                ? 'text-emerald-500 hover:bg-emerald-500/10'
                                : 'text-rose-500 hover:bg-rose-500/10'
                            }`}
                            title={u.accountStatus === 'suspended' ? 'Activate User' : 'Suspend User'}
                          >
                            {u.accountStatus === 'suspended' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <Ban className="w-3.5 h-3.5" />
                            )}
                          </button>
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
        <div className="px-4 py-3 border-t border-[var(--border-default)] flex items-center justify-between text-xs">
          <span className="text-[var(--text-muted)]">
            Page {page} of {totalPages}
          </span>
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

      {/* User Detail Modal */}
      {detailUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--border-default)] pb-3">
              <div>
                <h3 className="text-sm font-bold text-[var(--text-primary)]">
                  {detailLoading ? 'Loading User Profile...' : detailUser.name || detailUser.email}
                </h3>
                <p className="text-[11px] text-[var(--text-muted)]">{detailUser.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setDetailUser(null)}
                className="p-1.5 rounded-lg border border-[var(--border-default)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {detailLoading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
                <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" />
                Fetching user records...
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-xl bg-[var(--bg-secondary)]">
                    <div className="text-[10px] text-[var(--text-muted)]">Account Status</div>
                    <div className="font-semibold mt-0.5">{detailUser.accountStatus}</div>
                  </div>
                  <div className="p-3 rounded-xl bg-[var(--bg-secondary)]">
                    <div className="text-[10px] text-[var(--text-muted)]">Entitlement</div>
                    <div className="font-semibold mt-0.5">
                      {detailUser.entitlement?.isPro
                        ? detailUser.entitlement.planCode === 'pro_yearly'
                          ? 'CortexCode Pro Plus'
                          : 'CortexCode Pro'
                        : 'Free'}
                    </div>
                  </div>
                  <div className="p-3 rounded-xl bg-[var(--bg-secondary)]">
                    <div className="text-[10px] text-[var(--text-muted)]">Active Refresh Sessions</div>
                    <div className="font-semibold mt-0.5">{detailUser.refreshTokens?.length ?? 0}</div>
                  </div>
                </div>

                <div>
                  <h4 className="font-semibold text-[var(--text-primary)] mb-2">Recent Payments ({detailUser.payments?.length ?? 0})</h4>
                  {!detailUser.payments?.length ? (
                    <div className="text-[var(--text-muted)]">No payments recorded.</div>
                  ) : (
                    <div className="space-y-1.5">
                      {detailUser.payments.map((p: any) => (
                        <div key={p.id} className="p-2.5 rounded-xl bg-[var(--bg-secondary)] flex items-center justify-between">
                          <div>
                            <div className="font-medium">
                              ₹{(p.amount / 100).toFixed(2)} · {p.status}
                            </div>
                            <div className="text-[10px] text-[var(--text-muted)]">{p.razorpayOrderId}</div>
                          </div>
                          <span className="text-[10px] text-[var(--text-muted)]">
                            {new Date(p.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h4 className="font-semibold text-[var(--text-primary)] mb-2">Recent Security Events ({detailUser.securityEvents?.length ?? 0})</h4>
                  {!detailUser.securityEvents?.length ? (
                    <div className="text-[var(--text-muted)]">No security events recorded.</div>
                  ) : (
                    <div className="space-y-1.5">
                      {detailUser.securityEvents.map((ev: any) => (
                        <div key={ev.id} className="p-2 rounded-xl bg-[var(--bg-secondary)] flex items-center justify-between text-[11px]">
                          <span>{ev.type} · {ev.ipAddress || 'IP N/A'}</span>
                          <span className="text-[var(--text-muted)]">{new Date(ev.timestamp).toLocaleString()}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
