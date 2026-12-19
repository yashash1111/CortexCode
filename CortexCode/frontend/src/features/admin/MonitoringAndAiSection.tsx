'use client';

import React from 'react';
import Link from 'next/link';
import {
  Activity,
  Server,
  Sparkles,
  AlertTriangle,
  FileCode2,
  ShieldAlert,
  LogOut,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import type { MonitoringData } from './types';

function summarizeDevice(ua?: string | null): string {
  if (!ua) return 'Unknown device';
  const browser = ua.includes('Edg/')
    ? 'Edge'
    : ua.includes('Chrome/')
      ? 'Chrome'
      : ua.includes('Firefox/')
        ? 'Firefox'
        : ua.includes('Safari/')
          ? 'Safari'
          : 'Browser';
  const os = ua.includes('Mac OS')
    ? 'macOS'
    : ua.includes('Windows')
      ? 'Windows'
      : ua.includes('Android')
        ? 'Android'
        : ua.includes('iPhone') || ua.includes('iPad')
          ? 'iOS'
          : ua.includes('Linux')
            ? 'Linux'
            : 'Web';
  return `${browser} · ${os}`;
}

export function LiveSessionsSection({
  summary,
  onlineUsers,
  idleUsers = [],
  recentOfflineUsers = [],
  activeSessions,
  loading = false,
  onRevokeUserSessions,
}: {
  summary?: {
    totalRegistered: number;
    onlineCount: number;
    idleCount: number;
    offlineCount: number;
    activeSessionsCount: number;
  };
  onlineUsers: Array<{
    id: string;
    userId?: string;
    effectiveStatus?: string;
    activeTabs: number;
    currentPath?: string | null;
    deviceInfo?: string | null;
    lastHeartbeatAt: string;
    user?: { name?: string | null; email?: string | null };
  }>;
  idleUsers?: Array<{
    id: string;
    userId?: string;
    effectiveStatus?: string;
    activeTabs: number;
    currentPath?: string | null;
    deviceInfo?: string | null;
    lastHeartbeatAt: string;
    user?: { name?: string | null; email?: string | null };
  }>;
  recentOfflineUsers?: Array<{
    id: string;
    userId: string;
    lastHeartbeatAt: string;
    user?: { email?: string | null };
  }>;
  activeSessions: Array<{
    id: string;
    userId: string;
    createdAt: string;
    expiresAt: string;
    user?: { email?: string | null };
  }>;
  loading?: boolean;
  onRevokeUserSessions: (userId: string) => Promise<void>;
}) {
  if (loading && !summary && onlineUsers.length === 0 && activeSessions.length === 0) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-20 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="h-64 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
          <div className="h-64 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Real-Time Presence Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Total Registered Users</div>
          <div className="mt-1 text-2xl font-bold text-[var(--text-primary)]">
            {(summary?.totalRegistered ?? 0).toLocaleString()}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Online Now</div>
          <div className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400">
            {(summary?.onlineCount ?? onlineUsers.length).toLocaleString()}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Idle Users (2–10m)</div>
          <div className="mt-1 text-2xl font-bold text-amber-600 dark:text-amber-400">
            {(summary?.idleCount ?? idleUsers.length).toLocaleString()}
          </div>
        </div>
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
          <div className="text-[11px] font-medium text-[var(--text-muted)]">Active Sessions</div>
          <div className="mt-1 text-2xl font-bold text-[var(--accent-primary)]">
            {(summary?.activeSessionsCount ?? activeSessions.length).toLocaleString()}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-500" />
              Online &amp; Idle Users ({onlineUsers.length + idleUsers.length})
            </h3>
            <span className="text-[11px] text-[var(--text-muted)]">Live presence</span>
          </div>
          <div className="divide-y divide-[var(--border-default)] max-h-96 overflow-y-auto">
            {onlineUsers.length === 0 && idleUsers.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                No active user heartbeats recorded right now.
              </div>
            ) : (
              [...onlineUsers, ...idleUsers].map((u) => {
                const isIdle = u.effectiveStatus === 'idle';
                return (
                  <div key={u.id} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isIdle ? 'bg-amber-400' : 'bg-emerald-500'
                          }`}
                        />
                        <span className="font-semibold text-[var(--text-primary)] truncate">
                          {u.user?.name || u.user?.email}
                        </span>
                        {u.activeTabs > 1 && (
                          <span className="px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] text-[10px] text-[var(--text-muted)]">
                            {u.activeTabs} tabs
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] truncate">
                        {u.user?.email} · {u.currentPath || '/'} · {summarizeDevice(u.deviceInfo)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`text-[10px] font-semibold uppercase ${
                          isIdle
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {isIdle ? 'Idle' : 'Online'}
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        {new Date(u.lastHeartbeatAt).toLocaleTimeString()}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {recentOfflineUsers.length > 0 && (
            <div className="border-t border-[var(--border-default)] px-4 py-2.5 bg-[var(--bg-secondary)]/40">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
                Recently Offline (Last Seen)
              </div>
              <div className="space-y-1">
                {recentOfflineUsers.slice(0, 5).map((u) => (
                  <div key={u.id} className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                    <span className="truncate">{u.user?.email || u.userId}</span>
                    <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                      {new Date(u.lastHeartbeatAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Active JWT Refresh Sessions ({activeSessions.length})
            </h3>
            <span className="text-[11px] text-[var(--text-muted)]">Non-revoked tokens</span>
          </div>
          <div className="divide-y divide-[var(--border-default)] max-h-96 overflow-y-auto">
            {activeSessions.length === 0 ? (
              <div className="py-10 text-center text-xs text-[var(--text-muted)]">No active sessions found.</div>
            ) : (
              activeSessions.map((s) => (
                <div key={s.id} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--text-primary)] truncate">{s.user?.email || s.userId}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Issued {new Date(s.createdAt).toLocaleDateString()} · Expires{' '}
                      {new Date(s.expiresAt).toLocaleDateString()}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRevokeUserSessions(s.userId)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-500/30 text-rose-500 text-[11px] font-semibold hover:bg-rose-500/10 cursor-pointer shrink-0"
                  >
                    <LogOut className="w-3 h-3" /> Revoke
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export interface AdminNotificationMetrics {
  summary: {
    emailsSent: number;
    emailsDelivered: number;
    emailsBounced: number;
    emailsFailed: number;
    emailsComplained: number;
    pushSent: number;
    pushFailed: number;
    activeDeviceTokens: number;
  };
  providerHealth: {
    resendApiConfigured: boolean;
    resendSmtpConfigured: boolean;
    resendWebhookConfigured: boolean;
    firebaseAdminConfigured: boolean;
    fromAddress: string;
  };
  dailyActivity: Array<{
    date: string;
    emailsSent: number;
    emailsFailed: number;
    pushSent: number;
  }>;
  recentEvents: Array<{
    id: string;
    eventId: string;
    channel: string;
    provider: string;
    status: string;
    recipient?: string | null;
    errorMessage?: string | null;
    createdAt: string;
    user?: { email?: string | null; name?: string | null } | null;
  }>;
  failures: Array<{
    id: string;
    eventId: string;
    channel: string;
    provider: string;
    status: string;
    recipient?: string | null;
    errorMessage?: string | null;
    createdAt: string;
  }>;
}

export function MonitoringAndAiSection({
  data,
  notificationMetrics,
  loading,
}: {
  data: MonitoringData | null;
  notificationMetrics?: AdminNotificationMetrics | null;
  loading: boolean;
}) {
  if (loading && !data) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-24 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
          ))}
        </div>
        <div className="h-64 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="p-8 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] text-center text-xs text-[var(--text-muted)]">
        Monitoring telemetry unavailable.
      </div>
    );
  }

  const providers = Object.entries(data.health?.providersConfigured || {});

  return (
    <div className="space-y-5">
      {/* Infrastructure Health Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          {
            label: 'PostgreSQL (Neon)',
            status: data.health.database,
            meta: 'Primary relational database',
          },
          {
            label: 'Redis Queue',
            status: data.health.redis,
            meta: data.health.redisDetails
              ? data.health.redisDetails.healthy
                ? `Latency ${data.health.redisDetails.latencyMs ?? 0}ms · ${data.health.redisDetails.workersActive} workers · ${data.health.redisDetails.totals.waiting} waiting · ${data.health.redisDetails.totals.failed} failed`
                : data.health.redisDetails.error || 'Redis connection unavailable'
              : 'BullMQ queue status',
          },
          {
            label: 'AI Gateway / Worker',
            status: data.health.aiService,
            meta: data.health.aiWorkerDetails
              ? data.health.aiWorkerDetails.healthy
                ? `v${data.health.aiWorkerDetails.version || '1.1.0'} · ${data.health.aiWorkerDetails.latencyMs ?? 0}ms · Auth verified`
                : data.health.aiWorkerDetails.error || 'Python worker unreachable'
              : 'FastAPI AI service',
          },
        ].map((svc) => {
          const ok = svc.status === 'healthy';
          return (
            <div key={svc.label} className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-[var(--text-muted)]">{svc.label}</div>
                <div className="text-base font-bold text-[var(--text-primary)] capitalize mt-0.5">{svc.status}</div>
                <div className="text-[11px] text-[var(--text-muted)] truncate mt-1">{svc.meta}</div>
              </div>
              {ok ? <CheckCircle2 className="w-6 h-6 text-emerald-500 shrink-0" /> : <XCircle className="w-6 h-6 text-rose-500 shrink-0" />}
            </div>
          );
        })}
      </div>

      {/* Real-Time BullMQ Queue Breakdown (when Redis telemetry is available) */}
      {data.health.redisDetails && data.health.redisDetails.queues.length > 0 && (
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              BullMQ Queues ({data.health.redisDetails.workersActive} active workers)
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              Last completed job:{' '}
              {data.health.redisDetails.lastJobCompletedAt
                ? new Date(data.health.redisDetails.lastJobCompletedAt).toLocaleString()
                : 'None since boot'}
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {data.health.redisDetails.queues.map((q) => (
              <div
                key={q.name}
                className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs space-y-1"
              >
                <div className="font-mono font-semibold text-[var(--text-primary)] truncate">{q.name}</div>
                <div className="grid grid-cols-3 gap-1 text-[10px] text-[var(--text-muted)]">
                  <span>Wait: {q.waiting}</span>
                  <span>Active: {q.active}</span>
                  <span>Done: {q.completed}</span>
                  <span className={q.failed > 0 ? 'text-rose-500 font-semibold' : ''}>Fail: {q.failed}</span>
                  <span>Delay: {q.delayed}</span>
                  <span>Pause: {q.paused}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Configured Providers */}
      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <Sparkles className="w-4 h-4 text-[#2563EB]" />
          Server-Side AI Provider Keys
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {providers.map(([name, configured]) => (
            <span
              key={name}
              className={`px-2.5 py-1 rounded-full text-[11px] font-semibold uppercase border ${
                configured
                  ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'
                  : 'bg-[var(--bg-secondary)] text-[var(--text-muted)] border-[var(--border-default)]'
              }`}
            >
              {name}: {configured ? 'Configured' : 'Not Configured'}
            </span>
          ))}
          <Link href="/admin/ai-providers" className="text-xs font-semibold text-[#2563EB] hover:underline ml-2">
            Manage Providers &rarr;
          </Link>
        </div>
      </div>

      {/* Real AI Usage Summary KPIs (Date-Filtered from PostgreSQL UsageLog) */}
      {data.aiAnalytics && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">Total AI Requests</div>
              <div className="text-2xl font-bold text-[var(--text-primary)] mt-1">
                {data.aiAnalytics.summary.totalRequests.toLocaleString()}
              </div>
              <div className="text-[11px] text-emerald-500 font-medium mt-0.5">
                {data.aiAnalytics.summary.successRate}% success ({data.aiAnalytics.summary.successfulRequests.toLocaleString()} ok)
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">Failed / Cancelled / 429</div>
              <div className="text-2xl font-bold text-[var(--text-primary)] mt-1">
                <span className={data.aiAnalytics.summary.failedRequests > 0 ? 'text-rose-500' : ''}>
                  {data.aiAnalytics.summary.failedRequests.toLocaleString()}
                </span>
                <span className="text-sm font-normal text-[var(--text-muted)]">
                  {' '}
                  / {data.aiAnalytics.summary.cancelledRequests} / {data.aiAnalytics.summary.rateLimitedRequests}
                </span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">Errors · Cancelled · Rate-limited</div>
            </div>
            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">Token Consumption</div>
              <div className="text-2xl font-bold text-[var(--text-primary)] mt-1">
                {data.aiAnalytics.summary.totalTokens.toLocaleString()}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                In: {data.aiAnalytics.summary.totalInputTokens.toLocaleString()} · Out:{' '}
                {data.aiAnalytics.summary.totalOutputTokens.toLocaleString()}
              </div>
            </div>
            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">Avg Response Latency</div>
              <div className="text-2xl font-bold text-[var(--text-primary)] mt-1">
                {data.aiAnalytics.summary.avgLatencyMs.toLocaleString()}ms
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                Est. Cost: ${data.aiAnalytics.summary.totalEstimatedCost.toFixed(4)}
              </div>
            </div>
          </div>

          {/* Usage Trend & Feature/Mode Breakdown */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#2563EB]" />
                  AI Usage Trend ({data.range === 'all' ? 'Monthly' : 'Daily'})
                </h3>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {data.aiAnalytics.dailyTrend.length} periods
                </span>
              </div>
              {data.aiAnalytics.dailyTrend.length === 0 ? (
                <div className="py-10 text-center text-xs text-[var(--text-muted)]">
                  No AI usage recorded in the selected date range.
                </div>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {(() => {
                    const maxReq = Math.max(1, ...data.aiAnalytics.dailyTrend.map((d) => d.requests));
                    return data.aiAnalytics.dailyTrend.map((pt) => (
                      <div key={pt.label} className="flex items-center gap-3 text-xs">
                        <span className="w-20 shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                          {pt.label}
                        </span>
                        <div className="flex-1 h-2.5 rounded-full bg-[var(--bg-secondary)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#2563EB]"
                            style={{ width: `${Math.max(4, Math.round((pt.requests / maxReq) * 100))}%` }}
                          />
                        </div>
                        <span className="w-28 shrink-0 text-right text-[11px] text-[var(--text-primary)] font-semibold">
                          {pt.requests} req · {pt.tokens.toLocaleString()}t
                        </span>
                      </div>
                    ));
                  })()}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#2563EB]" />
                  Usage by Feature &amp; AI Mode
                </h3>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {data.aiAnalytics.byFeatureAndMode.length} active
                </span>
              </div>
              <div className="overflow-x-auto max-h-60 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--bg-secondary)] text-[11px] text-[var(--text-muted)] border-b border-[var(--border-default)]">
                    <tr>
                      <th className="py-2 px-3 font-semibold">Feature</th>
                      <th className="py-2 px-3 font-semibold">Mode</th>
                      <th className="py-2 px-3 font-semibold text-right">Requests</th>
                      <th className="py-2 px-3 font-semibold text-right">Tokens</th>
                      <th className="py-2 px-3 font-semibold text-right">Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-default)]">
                    {data.aiAnalytics.byFeatureAndMode.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                          No AI feature activity in this period.
                        </td>
                      </tr>
                    ) : (
                      data.aiAnalytics.byFeatureAndMode.map((f) => (
                        <tr key={`${f.feature}-${f.mode}`}>
                          <td className="py-2 px-3 font-semibold text-[var(--text-primary)]">{f.feature}</td>
                          <td className="py-2 px-3 font-mono text-[11px] text-[var(--text-muted)]">{f.mode}</td>
                          <td className="py-2 px-3 text-right font-semibold">{f.requests.toLocaleString()}</td>
                          <td className="py-2 px-3 text-right">{f.tokens.toLocaleString()}</td>
                          <td className="py-2 px-3 text-right">{f.avgLatencyMs}ms</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* AI Model Usage Table */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <Server className="w-4 h-4 text-[#2563EB]" />
            AI Model Usage &amp; Latency (PostgreSQL UsageLog{data.range ? ` · ${data.range}` : ''})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--bg-secondary)] text-[11px] text-[var(--text-muted)] border-b border-[var(--border-default)]">
              <tr>
                <th className="py-2.5 px-4 font-semibold">Provider</th>
                <th className="py-2.5 px-4 font-semibold">Model</th>
                <th className="py-2.5 px-4 font-semibold text-right">Requests</th>
                <th className="py-2.5 px-4 font-semibold text-right">Tokens</th>
                <th className="py-2.5 px-4 font-semibold text-right">Avg Latency</th>
                <th className="py-2.5 px-4 font-semibold text-right">Errors</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-default)]">
              {data.aiModelStats.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                    No AI requests logged yet.
                  </td>
                </tr>
              ) : (
                data.aiModelStats.map((m) => (
                  <tr key={`${m.provider}-${m.model}`}>
                    <td className="py-2.5 px-4 uppercase font-semibold">{m.provider}</td>
                    <td className="py-2.5 px-4 font-mono text-[11px]">{m.model}</td>
                    <td className="py-2.5 px-4 text-right font-semibold">{m.requests.toLocaleString()}</td>
                    <td className="py-2.5 px-4 text-right">{m.tokens.toLocaleString()}</td>
                    <td className="py-2.5 px-4 text-right">{m.avgLatencyMs}ms</td>
                    <td className={`py-2.5 px-4 text-right font-semibold ${m.errors > 0 ? 'text-rose-500' : 'text-[var(--text-muted)]'}`}>
                      {m.errors}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Background Jobs & Security Failures */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
              <FileCode2 className="w-4 h-4 text-[#2563EB]" />
              Background Ingestion Jobs
            </h3>
            <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
              {data.ingestionCounts.map((c) => (
                <span key={c.status} className="px-2 py-0.5 rounded bg-[var(--bg-secondary)]">
                  {c.status}: <strong>{c._count.id}</strong>
                </span>
              ))}
            </div>
          </div>
          <div className="space-y-1.5 max-h-64 overflow-y-auto text-xs">
            {data.recentIngestionJobs.length === 0 ? (
              <div className="py-6 text-center text-[var(--text-muted)]">No background ingestion jobs recorded.</div>
            ) : (
              data.recentIngestionJobs.map((j) => (
                <div key={j.id} className="p-2.5 rounded-xl bg-[var(--bg-secondary)] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium truncate">
                      {j.moduleType.toUpperCase()} · {j.status} ({j.progress}%)
                    </div>
                    {j.error && <div className="text-[10px] text-rose-500 truncate">{j.error}</div>}
                  </div>
                  <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                    {new Date(j.createdAt).toLocaleDateString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
          <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
            <ShieldAlert className="w-4 h-4 text-rose-500" />
            Recent Provider &amp; Auth Failures
          </h3>
          <div className="space-y-1.5 max-h-64 overflow-y-auto text-xs">
            {data.providerEvents.length === 0 && data.failedAuthEvents.length === 0 ? (
              <div className="py-6 text-center text-[var(--text-muted)]">No provider or auth failures recorded.</div>
            ) : (
              <>
                {data.providerEvents.map((ev) => (
                  <div key={ev.id} className="p-2.5 rounded-xl bg-[var(--bg-secondary)] flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-medium flex items-center gap-1.5">
                        <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
                        <span className="truncate">{ev.provider} · {ev.status}</span>
                      </div>
                      {ev.errorMessage && <div className="text-[10px] text-rose-500 truncate">{ev.errorMessage}</div>}
                    </div>
                    <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                      {new Date(ev.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
                {data.failedAuthEvents.map((ev) => (
                  <div key={ev.id} className="p-2.5 rounded-xl bg-[var(--bg-secondary)] flex items-center justify-between gap-2">
                    <div className="truncate">
                      <span className="font-medium text-rose-500">{ev.type}</span> · {ev.user?.email || ev.ipAddress || 'Unknown'}
                    </div>
                    <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Real-Time Notification Delivery & Provider Health */}
      {notificationMetrics && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-between gap-3 flex-wrap">
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              Email &amp; Push Notification Providers
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {[
                { label: 'Resend API', ok: notificationMetrics.providerHealth.resendApiConfigured },
                { label: 'Resend SMTP', ok: notificationMetrics.providerHealth.resendSmtpConfigured },
                { label: 'Resend Webhook', ok: notificationMetrics.providerHealth.resendWebhookConfigured },
                { label: 'Firebase FCM', ok: notificationMetrics.providerHealth.firebaseAdminConfigured },
              ].map((p) => (
                <span
                  key={p.label}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                    p.ok
                      ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/30'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-muted)] border-[var(--border-default)]'
                  }`}
                >
                  {p.label}: {p.ok ? 'Configured' : 'Not Configured'}
                </span>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-3">
            {[
              { label: 'Emails Sent', val: notificationMetrics.summary.emailsSent },
              { label: 'Delivered', val: notificationMetrics.summary.emailsDelivered },
              { label: 'Bounced', val: notificationMetrics.summary.emailsBounced },
              { label: 'Email Failed', val: notificationMetrics.summary.emailsFailed },
              { label: 'Push Sent', val: notificationMetrics.summary.pushSent },
              { label: 'Active FCM Tokens', val: notificationMetrics.summary.activeDeviceTokens },
            ].map((stat) => (
              <div key={stat.label} className="p-3.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
                <div className="text-[11px] text-[var(--text-muted)]">{stat.label}</div>
                <div className="text-lg font-bold text-[var(--text-primary)] mt-1">{stat.val.toLocaleString()}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-2.5">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Recent Notification Events</h3>
              <div className="space-y-1.5 max-h-60 overflow-y-auto text-xs">
                {notificationMetrics.recentEvents.length === 0 ? (
                  <p className="py-6 text-center text-[var(--text-muted)]">No notification delivery events yet.</p>
                ) : (
                  notificationMetrics.recentEvents.map((ev) => (
                    <div key={ev.id} className="p-2.5 rounded-xl bg-[var(--bg-secondary)] flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium truncate">
                          [{ev.channel.toUpperCase()}] {ev.provider} · {ev.status}
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)] truncate">
                          {ev.recipient || ev.user?.email || ev.eventId}
                        </div>
                      </div>
                      <span className="text-[10px] text-[var(--text-muted)] shrink-0">
                        {new Date(ev.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-2.5">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Delivery Failures &amp; Bounces</h3>
              <div className="space-y-1.5 max-h-60 overflow-y-auto text-xs">
                {notificationMetrics.failures.length === 0 ? (
                  <p className="py-6 text-center text-[var(--text-muted)]">No delivery failures or bounces recorded.</p>
                ) : (
                  notificationMetrics.failures.map((f) => (
                    <div key={f.id} className="p-2.5 rounded-xl bg-rose-500/5 border border-rose-500/20 space-y-0.5">
                      <div className="font-medium text-rose-500">
                        {f.channel.toUpperCase()} · {f.status} ({f.provider})
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">{f.recipient || f.eventId}</div>
                      {f.errorMessage && <div className="text-[10px] text-rose-400 truncate">{f.errorMessage}</div>}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
