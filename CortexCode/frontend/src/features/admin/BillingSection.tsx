'use client';

import React from 'react';
import {
  CreditCard,
  Search,
  ChevronLeft,
  ChevronRight,
  Crown,
  IndianRupee,
  AlertCircle,
  RotateCcw,
} from 'lucide-react';

interface BillingSubscriptionRecord {
  id: string;
  status: string;
  currentPeriodEnd?: string | null;
  user?: { name?: string | null; email?: string | null };
  plan?: { name?: string | null; code?: string | null };
}

interface BillingPaymentRecord {
  id: string;
  razorpayOrderId: string;
  razorpayPaymentId?: string | null;
  mode?: string | null;
  status: string;
  amount: number;
  createdAt: string;
  user?: { name?: string | null; email?: string | null };
  plan?: { name?: string | null; code?: string | null };
}

interface BillingSectionProps {
  data: {
    subscriptions: BillingSubscriptionRecord[];
    payments: BillingPaymentRecord[];
    totalPayments?: number;
    page?: number;
    limit?: number;
    summary?: {
      capturedCount: number;
      failedCount: number;
      refundedCount: number;
      capturedRevenuePaise: number;
      liveRevenuePaise: number;
      testRevenuePaise: number;
      proMonthlyActive: number;
      proYearlyActive: number;
    };
  };
  loading: boolean;
  search: string;
  statusFilter: string;
  modeFilter: string;
  page: number;
  onSearchChange: (v: string) => void;
  onStatusChange: (v: string) => void;
  onModeChange: (v: string) => void;
  onPageChange: (p: number) => void;
}

function formatInr(paise: number) {
  return `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

export function BillingSection({
  data,
  loading,
  search,
  statusFilter,
  modeFilter,
  page,
  onSearchChange,
  onStatusChange,
  onModeChange,
  onPageChange,
}: BillingSectionProps) {
  const summary = data.summary;
  const limit = data.limit || 25;
  const totalPayments = data.totalPayments ?? data.payments.length;
  const totalPages = Math.max(1, Math.ceil(totalPayments / limit));

  return (
    <div className="space-y-5">
      {/* Summary KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Captured Revenue</span>
            <IndianRupee className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-xl font-bold text-[var(--text-primary)]">
            {summary ? formatInr(summary.capturedRevenuePaise) : 'Unavailable'}
          </div>
          {summary && (
            <div className="text-[11px] text-[var(--text-muted)]">
              Live: <strong className="text-emerald-500">{formatInr(summary.liveRevenuePaise)}</strong> · Test:{' '}
              <strong className="text-amber-500">{formatInr(summary.testRevenuePaise)}</strong>
            </div>
          )}
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Active Paid Plans</span>
            <Crown className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-xl font-bold text-[var(--text-primary)]">
            {summary ? summary.proMonthlyActive + summary.proYearlyActive : data.subscriptions.length}
          </div>
          {summary && (
            <div className="text-[11px] text-[var(--text-muted)]">
              Pro (₹499): <strong>{summary.proMonthlyActive}</strong> · Pro Plus (₹4,790):{' '}
              <strong>{summary.proYearlyActive}</strong>
            </div>
          )}
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Verified Captures</span>
            <CreditCard className="w-4 h-4 text-[#2563EB]" />
          </div>
          <div className="text-xl font-bold text-emerald-500">{summary?.capturedCount ?? 0}</div>
          <div className="text-[11px] text-[var(--text-muted)]">Signature / webhook verified</div>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-1.5">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>Failed &amp; Refunded</span>
            <AlertCircle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="text-xl font-bold text-[var(--text-primary)]">
            <span className="text-rose-500">{summary?.failedCount ?? 0}</span>
            <span className="text-[var(--text-muted)] mx-1.5">/</span>
            <span className="text-amber-500 inline-flex items-center gap-1">
              <RotateCcw className="w-3.5 h-3.5" />
              {summary?.refundedCount ?? 0}
            </span>
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">Excluded from revenue totals</div>
        </div>
      </div>

      {/* Filters */}
      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 flex-wrap flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search Razorpay Order ID, Payment ID, or email..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => onStatusChange(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
          >
            <option value="all">All Statuses</option>
            <option value="captured">Captured</option>
            <option value="failed">Failed</option>
            <option value="refunded">Refunded</option>
            <option value="created">Pending / Created</option>
          </select>

          <select
            value={modeFilter}
            onChange={(e) => onModeChange(e.target.value)}
            className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
          >
            <option value="all">All Modes (Live &amp; Test)</option>
            <option value="live">Live Transactions Only</option>
            <option value="test">Test Transactions Only</option>
          </select>
        </div>
      </div>

      {/* Payments Ledger */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Razorpay Payment Ledger</h3>
          <span className="text-[11px] text-[var(--text-muted)]">{totalPayments} matching transactions</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-secondary)] text-[11px] text-[var(--text-muted)] border-b border-[var(--border-default)]">
              <tr>
                <th className="py-2.5 px-4 font-semibold">Customer</th>
                <th className="py-2.5 px-4 font-semibold">Plan</th>
                <th className="py-2.5 px-4 font-semibold">Order / Payment ID</th>
                <th className="py-2.5 px-4 font-semibold">Mode</th>
                <th className="py-2.5 px-4 font-semibold">Status</th>
                <th className="py-2.5 px-4 font-semibold text-right">Amount</th>
                <th className="py-2.5 px-4 font-semibold text-right">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-default)]">
              {loading && data.payments.length === 0 ? (
                Array.from({ length: 4 }).map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    <td colSpan={7} className="py-4 px-4">
                      <div className="h-4 rounded bg-[var(--bg-secondary)] w-full" />
                    </td>
                  </tr>
                ))
              ) : data.payments.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[var(--text-muted)]">
                    No Razorpay payments match the current filters.
                  </td>
                </tr>
              ) : (
                data.payments.map((p) => (
                  <tr key={p.id} className="hover:bg-[var(--bg-secondary)]/40">
                    <td className="py-3 px-4">
                      <div className="font-medium text-[var(--text-primary)]">{p.user?.name || 'User'}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{p.user?.email}</div>
                    </td>
                    <td className="py-3 px-4 font-medium">{p.plan?.name || p.plan?.code || 'Plan'}</td>
                    <td className="py-3 px-4 font-mono text-[11px] text-[var(--text-secondary)]">
                      <div>{p.razorpayOrderId}</div>
                      {p.razorpayPaymentId && <div className="text-[10px] text-[var(--text-muted)]">{p.razorpayPaymentId}</div>}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          p.mode === 'live'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : 'bg-amber-500/15 text-amber-500'
                        }`}
                      >
                        {p.mode || 'test'}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                          p.status === 'captured'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : p.status === 'failed'
                              ? 'bg-rose-500/15 text-rose-500'
                              : p.status === 'refunded'
                                ? 'bg-amber-500/15 text-amber-500'
                                : 'bg-[var(--bg-secondary)] text-[var(--text-muted)]'
                        }`}
                      >
                        {p.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-semibold">{formatInr(p.amount)}</td>
                    <td className="py-3 px-4 text-right text-[11px] text-[var(--text-muted)]">
                      {new Date(p.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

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

      {/* Subscriptions Table */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">Subscriptions ({data.subscriptions.length})</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-secondary)] text-[11px] text-[var(--text-muted)] border-b border-[var(--border-default)]">
              <tr>
                <th className="py-2.5 px-4 font-semibold">Subscriber</th>
                <th className="py-2.5 px-4 font-semibold">Plan</th>
                <th className="py-2.5 px-4 font-semibold">Status</th>
                <th className="py-2.5 px-4 font-semibold">Valid Until</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-default)]">
              {data.subscriptions.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-[var(--text-muted)]">
                    No subscription records found.
                  </td>
                </tr>
              ) : (
                data.subscriptions.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-[var(--text-primary)]">{s.user?.name || 'User'}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{s.user?.email}</div>
                    </td>
                    <td className="py-2.5 px-4 font-medium">{s.plan?.name || s.plan?.code}</td>
                    <td className="py-2.5 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                          s.status === 'active'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : 'bg-[var(--bg-secondary)] text-[var(--text-muted)]'
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-[11px] text-[var(--text-muted)]">
                      {s.currentPeriodEnd ? new Date(s.currentPeriodEnd).toLocaleDateString() : 'N/A'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
