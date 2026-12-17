'use client';

import React from 'react';
import { Crown, Sparkles } from 'lucide-react';

export interface SubscriptionBadgeProps {
  isPro?: boolean;
  planCode?: string | null;
  size?: 'xs' | 'sm' | 'md';
  showFreeLabel?: boolean;
  className?: string;
}

export function getPlanDisplayName(planCode?: string | null, isPro?: boolean): string {
  if (!isPro || !planCode || planCode === 'free') return 'Free';
  if (planCode === 'pro_yearly') return 'CortexCode Pro Plus';
  return 'CortexCode Pro';
}

export default function SubscriptionBadge({
  isPro = false,
  planCode = 'free',
  size = 'sm',
  showFreeLabel = true,
  className = '',
}: SubscriptionBadgeProps) {
  const isProPlus = Boolean(isPro && planCode === 'pro_yearly');
  const isStandardPro = Boolean(isPro && !isProPlus);

  const sizeClasses =
    size === 'xs'
      ? 'px-2 py-0.5 text-[10px] gap-1'
      : size === 'md'
        ? 'px-3 py-1 text-xs gap-1.5'
        : 'px-2.5 py-0.5 text-[11px] gap-1';

  const iconSize = size === 'xs' ? 'w-2.5 h-2.5' : size === 'md' ? 'w-3.5 h-3.5' : 'w-3 h-3';

  if (isProPlus) {
    return (
      <span
        className={`inline-flex items-center font-extrabold tracking-wide rounded-full bg-gradient-to-r from-violet-600 via-indigo-600 to-amber-500 text-white shadow-md shadow-indigo-600/25 ring-1 ring-amber-300/50 shrink-0 ${sizeClasses} ${className}`}
      >
        <Sparkles className={`${iconSize} text-amber-200 shrink-0`} />
        <span>PRO PLUS</span>
      </span>
    );
  }

  if (isStandardPro) {
    return (
      <span
        className={`inline-flex items-center font-extrabold tracking-wide rounded-full bg-gradient-to-r from-[#2563EB] to-[#0284C7] text-white shadow-md shadow-[#2563EB]/25 ring-1 ring-sky-300/40 shrink-0 ${sizeClasses} ${className}`}
      >
        <Crown className={`${iconSize} text-sky-100 shrink-0`} />
        <span>PRO</span>
      </span>
    );
  }

  if (!showFreeLabel) return null;

  return (
    <span
      className={`inline-flex items-center font-semibold rounded-full bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 shrink-0 ${sizeClasses} ${className}`}
    >
      <span>Free Plan</span>
    </span>
  );
}
