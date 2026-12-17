'use client';

import React, { useState } from 'react';
import { BarChart3, TrendingUp } from 'lucide-react';
import type { TimeSeriesBucket } from './types';

function formatInr(paise: number) {
  return `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export function RevenueAndSignupsChart({ data }: { data: TimeSeriesBucket[] }) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [metric, setMetric] = useState<'revenue' | 'signups'>('revenue');

  if (!data || data.length === 0) {
    return (
      <div className="h-64 flex flex-col items-center justify-center text-xs text-[var(--text-muted)] gap-2">
        <BarChart3 className="w-6 h-6 opacity-40" />
        <span>No time-series records available for this date range.</span>
      </div>
    );
  }

  const maxVal = Math.max(
    1,
    ...data.map((d) => (metric === 'revenue' ? d.revenuePaise : d.signups))
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <TrendingUp className="w-4 h-4 text-[#2563EB]" />
          <h3 className="text-sm font-semibold text-[var(--text-primary)]">
            {metric === 'revenue' ? 'Verified Captured Revenue' : 'User Registrations'}
          </h3>
        </div>
        <div className="inline-flex rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => setMetric('revenue')}
            className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
              metric === 'revenue'
                ? 'bg-[#2563EB] text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Revenue (INR)
          </button>
          <button
            type="button"
            onClick={() => setMetric('signups')}
            className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
              metric === 'signups'
                ? 'bg-[#2563EB] text-white'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Signups
          </button>
        </div>
      </div>

      <div className="relative h-52 flex items-end gap-1.5 pt-6 pb-1 px-1 border-b border-[var(--border-default)]">
        {data.map((bucket, i) => {
          const val = metric === 'revenue' ? bucket.revenuePaise : bucket.signups;
          const pct = Math.max(val > 0 ? 6 : 2, Math.round((val / maxVal) * 100));
          const isHovered = hoveredIdx === i;

          return (
            <div
              key={bucket.key}
              onMouseEnter={() => setHoveredIdx(i)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="relative flex-1 h-full flex flex-col justify-end items-center group cursor-pointer"
            >
              {isHovered && (
                <div className="absolute -top-2 z-20 px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] shadow-lg text-[11px] whitespace-nowrap pointer-events-none">
                  <div className="font-semibold text-[var(--text-primary)]">{bucket.label}</div>
                  {metric === 'revenue' ? (
                    <div className="text-[var(--text-secondary)] space-y-0.5">
                      <div>Total: {formatInr(bucket.revenuePaise)}</div>
                      <div className="text-[10px] text-emerald-500">Live: {formatInr(bucket.liveRevenuePaise)}</div>
                      <div className="text-[10px] text-amber-500">Test: {formatInr(bucket.testRevenuePaise)}</div>
                    </div>
                  ) : (
                    <div className="text-[var(--text-secondary)]">{bucket.signups} new users</div>
                  )}
                </div>
              )}
              <div
                style={{ height: `${pct}%` }}
                className={`w-full max-w-[26px] rounded-t-md transition-all duration-200 ${
                  val === 0
                    ? 'bg-[var(--border-default)]/50'
                    : metric === 'revenue'
                      ? 'bg-[#2563EB] group-hover:bg-[#1D4ED8]'
                      : 'bg-emerald-500 group-hover:bg-emerald-600'
                }`}
              />
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] px-1">
        <span>{data[0]?.label}</span>
        <span>{data[Math.floor(data.length / 2)]?.label}</span>
        <span>{data[data.length - 1]?.label}</span>
      </div>
    </div>
  );
}

export function AiRequestsChart({ data }: { data: TimeSeriesBucket[] }) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (!data || data.length === 0) {
    return (
      <div className="h-52 flex items-center justify-center text-xs text-[var(--text-muted)]">
        No AI request telemetry recorded in this window.
      </div>
    );
  }

  const maxReq = Math.max(1, ...data.map((d) => d.aiRequests));

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-[var(--text-primary)]">AI Requests &amp; Errors</span>
        <div className="flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-[#38BDF8]" /> Requests
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-rose-500" /> Errors
          </span>
        </div>
      </div>

      <div className="relative h-44 flex items-end gap-1.5 pt-5 pb-1 px-1 border-b border-[var(--border-default)]">
        {data.map((bucket, i) => {
          const pct = Math.max(bucket.aiRequests > 0 ? 6 : 2, Math.round((bucket.aiRequests / maxReq) * 100));
          const errPct =
            bucket.aiRequests > 0 ? Math.round((bucket.aiErrors / bucket.aiRequests) * 100) : 0;

          return (
            <div
              key={bucket.key}
              onMouseEnter={() => setHoveredIdx(i)}
              onMouseLeave={() => setHoveredIdx(null)}
              className="relative flex-1 h-full flex flex-col justify-end items-center group cursor-pointer"
            >
              {hoveredIdx === i && (
                <div className="absolute -top-2 z-20 px-2.5 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] shadow-lg text-[11px] whitespace-nowrap pointer-events-none">
                  <div className="font-semibold text-[var(--text-primary)]">{bucket.label}</div>
                  <div className="text-[var(--text-secondary)]">
                    {bucket.aiRequests} reqs · <span className="text-rose-500">{bucket.aiErrors} errors</span>
                  </div>
                </div>
              )}
              <div
                style={{ height: `${pct}%` }}
                className={`w-full max-w-[22px] rounded-t-md overflow-hidden flex flex-col justify-end transition-all ${
                  bucket.aiRequests === 0 ? 'bg-[var(--border-default)]/40' : 'bg-[#38BDF8]/80 group-hover:bg-[#38BDF8]'
                }`}
              >
                {errPct > 0 && (
                  <div style={{ height: `${Math.max(12, errPct)}%` }} className="w-full bg-rose-500" />
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)] px-1">
        <span>{data[0]?.label}</span>
        <span>{data[data.length - 1]?.label}</span>
      </div>
    </div>
  );
}
