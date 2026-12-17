'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, RefreshCw, ChevronDown, ChevronUp, ShieldAlert, Clock } from 'lucide-react';
import type { AdminApiError } from '@/lib/adminError';

export function AdminErrorBanner({
  error,
  hasCachedData = false,
  retrying = false,
  onRetry,
  onDismiss,
}: {
  error: AdminApiError;
  hasCachedData?: boolean;
  retrying?: boolean;
  onRetry?: () => void;
  onDismiss?: () => void;
}) {
  const [showDetails, setShowDetails] = useState(false);

  return (
    <div
      role="alert"
      className="mb-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-[var(--text-primary)] space-y-2.5"
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-start gap-2.5 min-w-0">
          {error.isPermissionFailure || error.isAuthFailure ? (
            <ShieldAlert className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
          )}
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-rose-600 dark:text-rose-400">{error.title}</span>
              <span className="px-2 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/25 font-mono text-[10px] text-rose-600 dark:text-rose-300">
                {error.status ? `HTTP ${error.status}` : error.code}
              </span>
              {hasCachedData && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                  <Clock className="w-3 h-3" /> Showing stale data
                </span>
              )}
            </div>
            <p className="text-[var(--text-secondary)] leading-relaxed">{error.message}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {error.isAuthFailure ? (
            <Link
              href="/login?next=/admin"
              className="px-3 py-1.5 rounded-xl bg-rose-600 text-white text-[11px] font-semibold hover:bg-rose-700"
            >
              Sign In Again
            </Link>
          ) : (
            onRetry && (
              <button
                type="button"
                onClick={onRetry}
                disabled={retrying}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-rose-500/30 text-rose-600 dark:text-rose-400 text-[11px] font-semibold hover:bg-rose-500/15 disabled:opacity-60 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${retrying ? 'animate-spin' : ''}`} />
                {retrying ? 'Retrying...' : 'Retry'}
              </button>
            )
          )}
          <button
            type="button"
            onClick={() => setShowDetails((v) => !v)}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Diagnostics
            {showDetails ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] underline cursor-pointer"
            >
              Dismiss
            </button>
          )}
        </div>
      </div>

      {showDetails && (
        <div className="pt-2 border-t border-rose-500/20 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[11px] font-mono text-[var(--text-muted)]">
          <div className="truncate">
            <span className="text-[var(--text-secondary)]">Endpoint:</span> {error.endpoint}
          </div>
          <div>
            <span className="text-[var(--text-secondary)]">Code:</span> {error.code}
          </div>
          <div className="truncate">
            <span className="text-[var(--text-secondary)]">Request ID:</span> {error.requestId || 'unavailable'}
          </div>
          <div>
            <span className="text-[var(--text-secondary)]">Time:</span> {new Date(error.timestamp).toLocaleTimeString()}
          </div>
        </div>
      )}
    </div>
  );
}
