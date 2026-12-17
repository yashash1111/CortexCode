'use client';

import React from 'react';
import {
  Users,
  Crown,
  IndianRupee,
  AlertTriangle,
  Sparkles,
  Activity,
  Server,
  Shield,
  CreditCard,
  Clock,
  FileText,
  GitBranch,
  ClipboardCheck,
  Mic,
  FileSearch,
  Calendar,
  RefreshCw,
} from 'lucide-react';
import { RevenueAndSignupsChart, AiRequestsChart } from './AdminCharts';
import type { AdminTab, OverviewMetrics } from './types';

function formatInr(paise: number) {
  return `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function HealthDot({ status }: { status?: string }) {
  const ok = status === 'healthy';
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
        ok
          ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/25'
          : 'bg-rose-500/10 text-rose-500 border-rose-500/25'
      }`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${ok ? 'bg-emerald-500' : 'bg-rose-500'}`} />
      {status || 'unavailable'}
    </span>
  );
}

export function OverviewSkeleton() {
  return (
    <div className="space-y-5 animate-pulse">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="h-28 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 h-72 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
        <div className="h-72 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
      </div>
    </div>
  );
}

export function OverviewSection({
  data,
  loading,
  onNavigateTab,
  onRetry,
}: {
  data: OverviewMetrics | null;
  loading: boolean;
  onNavigateTab?: (tab: AdminTab) => void;
  onRetry?: () => void;
}) {
  if (loading && !data) {
    return <OverviewSkeleton />;
  }

  if (!data) {
    return (
      <div className="p-8 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] text-center space-y-3">
        <p className="text-xs text-[var(--text-muted)]">
          Overview metrics are currently unavailable.
        </p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        )}
      </div>
    );
  }

  const totalPlans = Math.max(1, data.users.freeUsers + data.users.proMonthlyUsers + data.users.proYearlyUsers);
  const freePct = Math.round((data.users.freeUsers / totalPlans) * 100);
  const proPct = Math.round((data.users.proMonthlyUsers / totalPlans) * 100);
  const plusPct = Math.max(0, 100 - freePct - proPct);
  const isBoundedRange = data.range !== 'all';
  const periodLabel =
    data.range === 'today'
      ? 'Today (UTC)'
      : data.range === 'yesterday'
        ? 'Yesterday (UTC)'
        : data.range === '7d'
          ? 'Last 7 Days'
          : data.range === '30d'
            ? 'Last 30 Days'
            : data.range === 'custom'
              ? 'Custom Range'
              : 'All Time';

  const platformActivityCards = [
    {
      label: 'Mock Interviews Completed',
      value: data.activity.mockInterviewsCompleted ?? data.activity.mockInterviews,
      sub:
        data.activity.mockInterviews !== (data.activity.mockInterviewsCompleted ?? data.activity.mockInterviews)
          ? `${data.activity.mockInterviews} total started`
          : isBoundedRange && data.lifetimeActivity
            ? `Lifetime: ${data.lifetimeActivity.mockInterviewsCompleted.toLocaleString()}`
            : 'Verified PostgreSQL sessions',
      icon: Mic,
      color: 'text-indigo-500',
      targetTab: 'monitoring' as AdminTab,
    },
    {
      label: 'Resume Analyses Completed',
      value: data.activity.resumeAnalysesCompleted ?? data.activity.resumeAnalyses,
      sub:
        data.activity.resumeAnalyses !== (data.activity.resumeAnalysesCompleted ?? data.activity.resumeAnalyses)
          ? `${data.activity.resumeAnalyses} total uploaded`
          : isBoundedRange && data.lifetimeActivity
            ? `Lifetime: ${data.lifetimeActivity.resumeAnalysesCompleted.toLocaleString()}`
            : 'Completed AI evaluations',
      icon: FileSearch,
      color: 'text-emerald-500',
      targetTab: 'monitoring' as AdminTab,
    },
    {
      label: 'Documents Uploaded',
      value: data.activity.documentsUploaded,
      sub:
        isBoundedRange && data.lifetimeActivity
          ? `Lifetime: ${data.lifetimeActivity.documentsUploaded.toLocaleString()}`
          : 'Indexed & pending docs',
      icon: FileText,
      color: 'text-blue-500',
      targetTab: 'monitoring' as AdminTab,
    },
    {
      label: 'Repositories Connected',
      value: data.activity.repositoriesConnected,
      sub:
        isBoundedRange && data.lifetimeActivity
          ? `Lifetime: ${data.lifetimeActivity.repositoriesConnected.toLocaleString()}`
          : 'GitHub repositories',
      icon: GitBranch,
      color: 'text-purple-500',
      targetTab: 'users' as AdminTab,
    },
    {
      label: 'Assessments Completed',
      value: data.activity.assessmentsCompleted,
      sub:
        isBoundedRange && data.lifetimeActivity
          ? `Lifetime: ${data.lifetimeActivity.assessmentsCompleted.toLocaleString()}`
          : 'Submitted sessions',
      icon: ClipboardCheck,
      color: 'text-amber-500',
      targetTab: 'monitoring' as AdminTab,
    },
  ];

  return (
    <div className={`space-y-6 transition-opacity ${loading ? 'opacity-65' : 'opacity-100'}`}>
      {/* Active Date Range Context Strip */}
      <div className="px-4 py-2.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-between gap-3 flex-wrap text-xs">
        <div className="flex items-center gap-2 text-[var(--text-primary)] font-medium">
          <Calendar className="w-3.5 h-3.5 text-[#2563EB]" />
          <span>Active Filter: <strong>{periodLabel}</strong></span>
          {data.dateWindow && (
            <span className="text-[11px] text-[var(--text-muted)]">
              ({data.dateWindow.startIso.slice(0, 10)} → {data.dateWindow.endIso.slice(0, 10)} · {data.dateWindow.granularity} · {data.dateWindow.timezone})
            </span>
          )}
        </div>
        {loading && (
          <span className="inline-flex items-center gap-1.5 text-[11px] text-[#2563EB] font-semibold">
            <RefreshCw className="w-3 h-3 animate-spin" /> Updating metrics...
          </span>
        )}
      </div>

      {/* Primary KPI Grid (Lifetime vs Period-Filtered clearly labeled) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span className="font-medium">Total Registered Users (Lifetime)</span>
            <Users className="w-4 h-4 text-[#2563EB]" />
          </div>
          <div className="text-2xl font-bold text-[var(--text-primary)]">{data.users.total.toLocaleString()}</div>
          <div className="text-[11px] text-[var(--text-secondary)] flex items-center justify-between gap-2">
            <span>
              {typeof data.users.newRegistrationsInRange === 'number'
                ? `+${data.users.newRegistrationsInRange.toLocaleString()} in ${periodLabel}`
                : `${data.users.active} active · ${data.users.suspended} suspended`}
            </span>
            <span className="text-emerald-500 font-semibold">{data.users.onlineNow} online</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span className="font-medium">Paid Subscribers (Lifetime)</span>
            <Crown className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-bold text-[var(--text-primary)]">{data.users.proUsers.toLocaleString()}</div>
          <div className="text-[11px] text-[var(--text-secondary)]">
            Pro: <strong>{data.users.proMonthlyUsers}</strong> · Pro Plus:{' '}
            <strong>{data.users.proYearlyUsers}</strong>
            {typeof data.subscriptions.newInRange === 'number' && isBoundedRange && (
              <span className="text-emerald-500 font-semibold"> · +{data.subscriptions.newInRange} new</span>
            )}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span className="font-medium">Captured Revenue ({periodLabel})</span>
            <IndianRupee className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold text-[var(--text-primary)]">
            {formatInr(data.payments.totalRevenueInrPaise)}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] flex items-center justify-between">
            <span className="text-emerald-500">Live: {formatInr(data.payments.liveRevenueInrPaise)}</span>
            <span className="text-amber-500">Test: {formatInr(data.payments.testRevenueInrPaise)}</span>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-2">
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span className="font-medium">AI Requests ({periodLabel})</span>
            <Sparkles className="w-4 h-4 text-[#38BDF8]" />
          </div>
          <div className="text-2xl font-bold text-[var(--text-primary)]">
            {data.activity.aiRequests.toLocaleString()}
          </div>
          <div className="text-[11px] text-[var(--text-secondary)] flex items-center justify-between">
            <span>{data.activity.aiTokens.toLocaleString()} tokens · {data.activity.avgLatencyMs}ms</span>
            <span className={data.activity.aiErrors > 0 ? 'text-rose-500 font-semibold' : 'text-[var(--text-muted)]'}>
              {data.activity.aiErrors} errors
            </span>
          </div>
        </div>
      </div>

      {/* Platform Activity Section (All 5 Genuine Database Metrics) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#2563EB]" />
            Platform Activity ({periodLabel})
          </h3>
          <span className="text-[11px] text-[var(--text-muted)]">Real PostgreSQL counts</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {platformActivityCards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.label}
                type="button"
                onClick={() => onNavigateTab?.(card.targetTab)}
                className="text-left p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] hover:border-[#2563EB]/40 transition-colors space-y-1.5 cursor-pointer"
              >
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span className="font-medium leading-tight">{card.label}</span>
                  <Icon className={`w-4 h-4 shrink-0 ${card.color}`} />
                </div>
                <div className="text-2xl font-bold text-[var(--text-primary)]">
                  {card.value.toLocaleString()}
                </div>
                <div className="text-[11px] text-[var(--text-muted)] truncate">{card.sub}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Payment Integrity & System Health Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-between gap-4 flex-wrap">
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
              Payment Health (Filtered Window)
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              Captured: <strong className="text-emerald-500">{data.payments.verifiedCapturedCount}</strong> · Failed:{' '}
              <strong className="text-rose-500">{data.payments.failedCount}</strong> · Refunded:{' '}
              <strong className="text-amber-500">{data.payments.refundedCount}</strong> · Total Orders:{' '}
              <strong>{data.payments.totalTransactions}</strong>
            </div>
          </div>
          <div className="text-right text-[11px] text-[var(--text-muted)]">
            <div>Subs Active: <strong className="text-[var(--text-primary)]">{data.subscriptions.active}</strong></div>
            <div>Cancelled/Exp: <strong>{data.subscriptions.cancelled + data.subscriptions.expired}</strong></div>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
            <Server className="w-4 h-4 text-[#2563EB]" />
            Infrastructure Health
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] text-[var(--text-muted)]">DB:</span>
            <HealthDot status={data.health?.database} />
            <span className="text-[11px] text-[var(--text-muted)]">Redis:</span>
            <HealthDot status={data.health?.redis} />
            <span className="text-[11px] text-[var(--text-muted)]">AI:</span>
            <HealthDot status={data.health?.aiService} />
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
          <RevenueAndSignupsChart data={data.charts || []} />
        </div>
        <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-5">
          <AiRequestsChart data={data.charts || []} />

          <div className="pt-3 border-t border-[var(--border-default)] space-y-2">
            <div className="text-xs font-semibold text-[var(--text-primary)]">Plan Tier Distribution</div>
            <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-[var(--bg-secondary)]">
              <div style={{ width: `${freePct}%` }} className="bg-zinc-400" title={`Free: ${data.users.freeUsers}`} />
              <div style={{ width: `${proPct}%` }} className="bg-[#2563EB]" title={`Pro: ${data.users.proMonthlyUsers}`} />
              <div style={{ width: `${plusPct}%` }} className="bg-amber-500" title={`Pro Plus: ${data.users.proYearlyUsers}`} />
            </div>
            <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>Free ({data.users.freeUsers})</span>
              <span className="text-[#2563EB] font-medium">Pro ({data.users.proMonthlyUsers})</span>
              <span className="text-amber-500 font-medium">Pro Plus ({data.users.proYearlyUsers})</span>
            </div>
          </div>
        </div>
      </div>

      {/* AI Model Breakdown & Recent Activity Timeline */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">AI Model Usage Breakdown</h3>
            <span className="text-[11px] text-[var(--text-muted)]">From UsageLog</span>
          </div>

          {!data.aiBreakdown || data.aiBreakdown.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              No AI model requests logged in this date range.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[11px] text-[var(--text-muted)] border-b border-[var(--border-default)]">
                  <tr>
                    <th className="py-2 font-medium">Provider / Model</th>
                    <th className="py-2 font-medium text-right">Requests</th>
                    <th className="py-2 font-medium text-right">Tokens</th>
                    <th className="py-2 font-medium text-right">Avg Latency</th>
                    <th className="py-2 font-medium text-right">Errors</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {data.aiBreakdown.map((row) => (
                    <tr key={`${row.provider}-${row.model}`}>
                      <td className="py-2.5">
                        <div className="font-semibold text-[var(--text-primary)]">{row.model}</div>
                        <div className="text-[10px] text-[var(--text-muted)] uppercase">{row.provider}</div>
                      </td>
                      <td className="py-2.5 text-right font-medium">{row.requests.toLocaleString()}</td>
                      <td className="py-2.5 text-right text-[var(--text-secondary)]">{row.tokens.toLocaleString()}</td>
                      <td className="py-2.5 text-right text-[var(--text-secondary)]">{row.avgLatencyMs}ms</td>
                      <td className={`py-2.5 text-right font-semibold ${row.errors > 0 ? 'text-rose-500' : 'text-[var(--text-muted)]'}`}>
                        {row.errors}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
              <Activity className="w-4 h-4 text-[#2563EB]" />
              Recent Platform Activity
            </h3>
            <span className="text-[11px] text-[var(--text-muted)]">Payments · Security · Audits</span>
          </div>

          {!data.recentActivity || data.recentActivity.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              No recent platform activity recorded.
            </div>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {data.recentActivity.map((item) => (
                <div
                  key={item.id}
                  className="p-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="mt-0.5 p-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] shrink-0">
                      {item.category === 'payment' ? (
                        <CreditCard className="w-3.5 h-3.5 text-emerald-500" />
                      ) : item.category === 'security' ? (
                        <Shield className="w-3.5 h-3.5 text-amber-500" />
                      ) : (
                        <Clock className="w-3.5 h-3.5 text-[#2563EB]" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--text-primary)] truncate">{item.title}</div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        {item.actor} · {item.meta}
                      </div>
                    </div>
                  </div>
                  <span className="text-[10px] text-[var(--text-muted)] whitespace-nowrap shrink-0">
                    {new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
