'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crown,
  Sparkles,
  CheckCircle2,
  ShieldCheck,
  CreditCard,
  Smartphone,
  Loader2,
  AlertCircle,
  Clock,
  RefreshCw,
  XCircle,
  Receipt,
  Calendar,
  ArrowUpRight,
  Printer,
  Download,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '@/providers/AuthProvider';
import SubscriptionBadge, { getPlanDisplayName } from '@/components/SubscriptionBadge';

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, cb: (resp: Record<string, unknown>) => void) => void;
    };
  }
}

interface PlanItem {
  code: 'free' | 'pro_monthly' | 'pro_yearly';
  name: string;
  description: string;
  priceInrPaise: number;
  displayPriceInr: string;
  billingPeriodLabel: string;
  billingPeriodDays: number;
  features: {
    dailyAiMessages: number;
    monthlyResumeAnalyses: number;
    monthlyMockInterviews: number;
    maxDocSizeMb: number;
    advancedModels: boolean;
    githubDeepAudit: boolean;
    priorityProcessing: boolean;
    proAnalytics: boolean;
  };
}

interface PaymentRecord {
  id: string;
  razorpayOrderId: string;
  razorpayPaymentId?: string | null;
  amount: number;
  currency: string;
  method?: string | null;
  status: string;
  failureReason?: string | null;
  capturedAt?: string | null;
  createdAt: string;
  plan?: { code: string; name: string };
}

interface BillingStatus {
  entitlement: {
    tier: 'free' | 'pro';
    isPro: boolean;
    planCode: string;
    activeUntil: string | null;
  };
  subscription: {
    id: string;
    status: string;
    startsAt: string;
    expiresAt: string;
    cancelledAt?: string | null;
    autoRenew: boolean;
    lastPaymentId?: string | null;
    plan?: { code: string; name: string; priceInrPaise?: number; billingPeriodDays?: number };
  } | null;
  payments: PaymentRecord[];
}

function loadRazorpayScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function formatInr(paise: number): string {
  return `₹${(paise / 100).toLocaleString('en-IN', {
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function StatusPill({ status }: { status: string }) {
  const s = (status || 'unknown').toLowerCase();
  const styles =
    s === 'active' || s === 'captured'
      ? 'bg-blue-600 text-white border-blue-500 shadow-sm'
      : s === 'pending' || s === 'created' || s === 'authorized'
        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/35'
        : s === 'failed'
          ? 'bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/35'
          : s === 'cancelled'
            ? 'bg-orange-500/15 text-orange-600 dark:text-orange-300 border-orange-500/35'
            : 'bg-slate-500/15 text-slate-600 dark:text-slate-300 border-slate-500/30';

  const label =
    s === 'failed' ? 'Payment Failed' : s.charAt(0).toUpperCase() + s.slice(1);

  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${styles}`}>
      {label}
    </span>
  );
}

export default function BillingDashboard() {
  const { user, setUserProfile } = useAuth();
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [gatewayInfo, setGatewayInfo] = useState<{
    configured: boolean;
    mode: string;
    supportedMethods: string[];
  }>({ configured: false, mode: 'test', supportedMethods: [] });
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [checkoutState, setCheckoutState] = useState<{
    phase: 'idle' | 'creating_order' | 'awaiting_payment' | 'verifying' | 'pending' | 'success' | 'failed' | 'cancelled';
    message?: string;
    planCode?: 'pro_monthly' | 'pro_yearly';
  }>({ phase: 'idle' });
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'upgrade'; planCode: 'pro_monthly' | 'pro_yearly'; planName: string; price: string }
    | { type: 'cancel' }
    | null
  >(null);
  const [cancelling, setCancelling] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<PaymentRecord | null>(null);
  const statusCardRef = useRef<HTMLDivElement>(null);
  const setUserProfileRef = useRef(setUserProfile);
  useEffect(() => {
    setUserProfileRef.current = setUserProfile;
  }, [setUserProfile]);

  const loadBilling = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      const [plansRes, statusRes] = await Promise.all([
        fetch('/api/billing/plans', { cache: 'no-store' }),
        fetch('/api/billing/status', { cache: 'no-store' }),
      ]);
      const plansJson = await plansRes.json().catch(() => ({}));
      const statusJson = await statusRes.json().catch(() => ({}));

      if (plansJson?.success && plansJson?.data) {
        setPlans(plansJson.data.plans || []);
        setGatewayInfo(plansJson.data.gateway || { configured: false, mode: 'test', supportedMethods: [] });
      }
      if (statusJson?.success && statusJson?.data) {
        setStatus(statusJson.data);
        if (statusJson.data.entitlement) {
          setUserProfileRef.current({ entitlement: statusJson.data.entitlement });
        }
      }
      if (!plansRes.ok || !statusRes.ok) {
        setLoadError('Unable to load complete billing details right now. Please try refreshing.');
      }
    } catch {
      setLoadError('Network error while loading subscription details.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadBilling();
    });
  }, [loadBilling]);

  const handleManualRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([loadBilling(true), new Promise((r) => setTimeout(r, 400))]);
    } finally {
      setRefreshing(false);
    }
  };

  const pollPendingActivation = async (planCode: 'pro_monthly' | 'pro_yearly') => {
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 2500));
      const res = await fetch('/api/billing/status', { cache: 'no-store' }).catch(() => null);
      if (!res || !res.ok) continue;
      const json = await res.json().catch(() => ({}));
      const ent = json?.data?.entitlement;
      if (ent?.isPro && ent?.planCode === planCode) {
        setStatus(json.data);
        setUserProfile({ entitlement: ent });
        setCheckoutState({
          phase: 'success',
          planCode,
          message: `Payment confirmed! ${getPlanDisplayName(planCode, true)} is now active on your account.`,
        });
        return;
      }
    }
    setCheckoutState({
      phase: 'pending',
      planCode,
      message: 'Payment Verification Pending — your subscription will activate automatically as soon as Razorpay confirms capture.',
    });
  };

  const handleUpgrade = async (planCode: 'pro_monthly' | 'pro_yearly') => {
    if (
      checkoutState.phase === 'creating_order' ||
      checkoutState.phase === 'awaiting_payment' ||
      checkoutState.phase === 'verifying'
    ) {
      return;
    }
    setConfirmAction(null);
    setCheckoutState({ phase: 'creating_order', planCode, message: 'Creating secure Razorpay payment order...' });

    try {
      const orderRes = await fetch('/api/billing/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ planCode }),
      });
      const orderJson = await orderRes.json().catch(() => ({}));

      if (!orderRes.ok || !orderJson?.success || !orderJson?.data) {
        throw new Error(
          orderJson?.error?.message || 'Unable to initiate payment order. Please try again.'
        );
      }

      const sdkLoaded = await loadRazorpayScript();
      if (!sdkLoaded || !window.Razorpay) {
        throw new Error('Could not load Razorpay Checkout SDK. Check your network connection.');
      }

      const orderData = orderJson.data as {
        orderId: string;
        amount: number;
        currency: string;
        keyId: string;
        plan: { name: string };
        prefill?: { name?: string; email?: string; contact?: string };
      };

      setCheckoutState({
        phase: 'awaiting_payment',
        planCode,
        message: 'Complete payment in Razorpay Checkout (Cards, UPI, Google Pay, PhonePe, Paytm)...',
      });

      const rzp = new window.Razorpay({
        key: orderData.keyId,
        amount: orderData.amount,
        currency: orderData.currency,
        name: 'CortexCode',
        description: orderData.plan.name,
        order_id: orderData.orderId,
        prefill: orderData.prefill || {},
        theme: { color: planCode === 'pro_yearly' ? '#4F46E5' : '#2563EB' },
        modal: {
          ondismiss: () => {
            setCheckoutState({
              phase: 'cancelled',
              planCode,
              message: 'Checkout was closed before completing payment. Your current subscription remains unchanged.',
            });
          },
        },
        handler: async (response: Record<string, unknown>) => {
          setCheckoutState({
            phase: 'verifying',
            planCode,
            message: 'Verifying payment signature & capture status...',
          });
          try {
            const verifyRes = await fetch('/api/billing/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({
                razorpay_order_id: response.razorpay_order_id,
                razorpay_payment_id: response.razorpay_payment_id,
                razorpay_signature: response.razorpay_signature,
              }),
            });
            const verifyJson = await verifyRes.json().catch(() => ({}));
            if (!verifyRes.ok || !verifyJson?.success) {
              if (verifyJson?.error?.pending) {
                setCheckoutState({
                  phase: 'pending',
                  planCode,
                  message: 'Payment Verification Pending — checking confirmation status...',
                });
                await pollPendingActivation(planCode);
                return;
              }
              throw new Error(
                verifyJson?.error?.message || 'Payment signature verification failed. Plan was not activated.'
              );
            }

            if (verifyJson.data?.entitlement) {
              setUserProfile({ entitlement: verifyJson.data.entitlement });
            }
            await loadBilling(true);
            setCheckoutState({
              phase: 'success',
              planCode,
              message: `Payment verified! ${getPlanDisplayName(planCode, true)} is now active on your account.`,
            });
          } catch (err: unknown) {
            setCheckoutState({
              phase: 'failed',
              planCode,
              message: err instanceof Error ? err.message : 'Payment verification failed.',
            });
          }
        },
      });

      rzp.on('payment.failed', (resp: Record<string, unknown>) => {
        const errObj = (resp.error || {}) as Record<string, unknown>;
        setCheckoutState({
          phase: 'failed',
          planCode,
          message: String(errObj.description || 'Payment failed at gateway. Your current subscription remains unchanged.'),
        });
      });

      rzp.open();
    } catch (err: unknown) {
      setCheckoutState({
        phase: 'failed',
        planCode,
        message: err instanceof Error ? err.message : 'Unable to start Razorpay Checkout.',
      });
    }
  };

  const handleCancelSubscription = async () => {
    setConfirmAction(null);
    setCancelling(true);
    try {
      const res = await fetch('/api/billing/cancel', {
        method: 'POST',
        credentials: 'include',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error?.message || 'Failed to cancel subscription.');
      }
      await loadBilling(true);
      setCheckoutState({
        phase: 'cancelled',
        message:
          json.message ||
          'Subscription renewal cancelled. Your paid access remains active until the end of your billing period.',
      });
    } catch (err: unknown) {
      setCheckoutState({
        phase: 'failed',
        message: err instanceof Error ? err.message : 'Cancellation failed.',
      });
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-xs text-[var(--text-muted)] gap-2.5">
        <Loader2 className="w-5 h-5 animate-spin text-[#2563EB]" />
        <span>Loading Subscription &amp; Billing...</span>
      </div>
    );
  }

  const isPro = Boolean(status?.entitlement?.isPro);
  const currentPlanCode = isPro ? status?.entitlement?.planCode || 'pro_monthly' : 'free';
  const currentPlanName = getPlanDisplayName(currentPlanCode, isPro);
  const isProPlus = currentPlanCode === 'pro_yearly' && isPro;
  const isAdmin =
    user?.role === 'SUPER_ADMIN' &&
    user?.email?.trim().toLowerCase() === 'yashashyashash1@gmail.com';
  const latestCapturedPayment = status?.payments?.find((p) => p.status === 'captured') || status?.payments?.[0] || null;
  const activeBillingPeriod =
    currentPlanCode === 'pro_yearly' ? 'Yearly (365 days)' : currentPlanCode === 'pro_monthly' ? 'Monthly (30 days)' : 'Free Tier';

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12 animate-auth-card">
      {/* Subscription Header */}
      <div className="relative overflow-hidden p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-[var(--shadow-lg)] flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div
          className={`absolute -top-24 -right-24 w-72 h-72 rounded-full blur-3xl pointer-events-none ${
            isProPlus ? 'bg-indigo-500/15' : 'bg-[#2563EB]/12'
          }`}
        />

        <div className="relative flex items-start sm:items-center gap-4">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center text-white shadow-lg shrink-0 ${
              isProPlus
                ? 'bg-gradient-to-br from-violet-600 via-indigo-600 to-amber-500 shadow-indigo-600/25'
                : 'bg-gradient-to-br from-[#2563EB] to-[#0284C7] shadow-[#2563EB]/25'
            }`}
          >
            {isProPlus ? <Sparkles className="w-6 h-6" /> : <Crown className="w-6 h-6" />}
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-bold text-[var(--text-primary)] tracking-tight">
                Subscription &amp; Billing
              </h1>
              <SubscriptionBadge isPro={isPro} planCode={currentPlanCode} size="sm" />
              {status?.subscription && <StatusPill status={status.subscription.status} />}
            </div>
            <p className="text-xs sm:text-sm text-[var(--text-muted)]">
              Manage your CortexCode plan, Razorpay INR payments, invoices, and feature entitlements.
            </p>
            <div className="flex items-center gap-3 flex-wrap pt-1 text-[11px] text-[var(--text-secondary)]">
              <span>
                Current Plan: <strong className="text-[var(--text-primary)]">{currentPlanName}</strong>
              </span>
              <span>·</span>
              <span>
                Billing Period: <strong className="text-[var(--text-primary)]">{activeBillingPeriod}</strong>
              </span>
              {status?.entitlement?.activeUntil && (
                <>
                  <span>·</span>
                  <span>
                    Valid Until:{' '}
                    <strong className="text-[var(--text-primary)]">
                      {new Date(status.entitlement.activeUntil).toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </strong>
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="relative flex items-center gap-2.5 shrink-0">
          {isAdmin && (
            <span className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-muted)]">
              Gateway: {gatewayInfo.configured ? gatewayInfo.mode.toUpperCase() : 'UNCONFIGURED'}
            </span>
          )}
          <button
            type="button"
            onClick={handleManualRefresh}
            disabled={refreshing}
            className="group inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)] transition-all duration-200 active:scale-95 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#2563EB] dark:text-[#38BDF8] transition-transform duration-300 ${
                refreshing ? 'animate-spin' : 'group-hover:rotate-45'
              }`}
            />
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Network / Load Error */}
      {loadError && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={handleManualRefresh}
            className="px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Checkout Lifecycle Banner */}
      {checkoutState.phase !== 'idle' && checkoutState.message && (
        <div
          className={`p-4 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
            checkoutState.phase === 'success'
              ? 'bg-blue-500/10 border-blue-500/35 text-blue-700 dark:text-sky-300'
              : checkoutState.phase === 'failed'
                ? 'bg-rose-500/10 border-rose-500/35 text-rose-600 dark:text-rose-300'
                : checkoutState.phase === 'cancelled' || checkoutState.phase === 'pending'
                  ? 'bg-amber-500/10 border-amber-500/35 text-amber-700 dark:text-amber-300'
                  : 'bg-[#2563EB]/10 border-[#2563EB]/30 text-[#2563EB] dark:text-[#38BDF8]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {checkoutState.phase === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : checkoutState.phase === 'failed' ? (
              <XCircle className="w-4 h-4 shrink-0" />
            ) : checkoutState.phase === 'creating_order' || checkoutState.phase === 'verifying' ? (
              <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
            ) : (
              <Clock className="w-4 h-4 shrink-0" />
            )}
            <span className="font-medium">{checkoutState.message}</span>
          </div>
          {checkoutState.phase === 'failed' && checkoutState.planCode && (
            <button
              type="button"
              onClick={() => handleUpgrade(checkoutState.planCode!)}
              className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold shrink-0 cursor-pointer"
            >
              Retry Payment
            </button>
          )}
        </div>
      )}

      {/* Three Pricing Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
        {plans.map((plan) => {
          const isCurrent = currentPlanCode === plan.code;
          const isProCard = plan.code === 'pro_monthly';
          const isProPlusCard = plan.code === 'pro_yearly';
          const isPaid = plan.code !== 'free';
          const isBlockedDowngrade = isProPlus && isProCard;

          const cardBorder = isCurrent
            ? isProPlusCard
              ? 'border-indigo-500 ring-2 ring-indigo-500/25 shadow-xl shadow-indigo-500/10'
              : isProCard
                ? 'border-[#2563EB] ring-2 ring-[#2563EB]/25 shadow-xl shadow-[#2563EB]/10'
                : 'border-slate-400 dark:border-slate-500 ring-1 ring-slate-400/20'
            : isProPlusCard
              ? 'border-indigo-500/45 hover:border-indigo-500 shadow-lg shadow-indigo-500/5'
              : isProCard
                ? 'border-[#2563EB]/45 hover:border-[#2563EB] shadow-lg shadow-[#2563EB]/5'
                : 'border-[var(--border-default)] hover:border-slate-400/60';

          return (
            <div
              key={plan.code}
              className={`relative p-6 rounded-2xl bg-[var(--bg-card)] border flex flex-col justify-between gap-6 transition-all duration-200 hover:-translate-y-0.5 ${cardBorder}`}
            >
              {/* Top Pill */}
              {isCurrent ? (
                <span
                  className={`absolute -top-3 right-5 px-3 py-0.5 rounded-full text-white text-[10px] font-extrabold tracking-wide shadow-md ${
                    isProPlusCard
                      ? 'bg-gradient-to-r from-violet-600 via-indigo-600 to-amber-500'
                      : isProCard
                        ? 'bg-gradient-to-r from-[#2563EB] to-[#0284C7]'
                        : 'bg-slate-600'
                  }`}
                >
                  CURRENT PLAN
                </span>
              ) : isProPlusCard ? (
                <span className="absolute -top-3 right-5 px-3 py-0.5 rounded-full bg-gradient-to-r from-violet-600 via-indigo-600 to-amber-500 text-white text-[10px] font-extrabold tracking-wide shadow-md">
                  BEST VALUE · SAVE 20%
                </span>
              ) : isProCard ? (
                <span className="absolute -top-3 right-5 px-3 py-0.5 rounded-full bg-gradient-to-r from-[#2563EB] to-[#0284C7] text-white text-[10px] font-extrabold tracking-wide shadow-md">
                  MOST FLEXIBLE
                </span>
              ) : null}

              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
                      {isProPlusCard && <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />}
                      {isProCard && <Zap className="w-4 h-4 text-[#2563EB] dark:text-[#38BDF8] shrink-0" />}
                      <span>{plan.name}</span>
                    </h2>
                    <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">{plan.description}</p>
                  </div>
                </div>

                <div className="flex items-baseline gap-1.5">
                  <span className="text-3xl font-black text-[var(--text-primary)] tracking-tight">
                    {plan.displayPriceInr}
                  </span>
                  <span className="text-xs font-medium text-[var(--text-muted)]">
                    / {plan.billingPeriodLabel}
                  </span>
                </div>

                <ul className="space-y-2.5 pt-3 border-t border-[var(--border-default)] text-xs text-[var(--text-secondary)]">
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#38BDF8] shrink-0" />
                    <span>{plan.features.dailyAiMessages} AI chat messages / day</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#38BDF8] shrink-0" />
                    <span>{plan.features.monthlyResumeAnalyses} AI resume analyses / month</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#38BDF8] shrink-0" />
                    <span>{plan.features.monthlyMockInterviews} AI mock interviews / month</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#38BDF8] shrink-0" />
                    <span>Up to {plan.features.maxDocSizeMb} MB document RAG uploads</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 ${
                        plan.features.advancedModels
                          ? 'text-[#2563EB] dark:text-[#38BDF8]'
                          : 'text-[var(--text-muted)] opacity-35'
                      }`}
                    />
                    <span className={plan.features.advancedModels ? '' : 'opacity-50 line-through'}>
                      Advanced AI models &amp; deep GitHub audits
                    </span>
                  </li>
                  {isProPlusCard && (
                    <li className="flex items-center gap-2 font-medium text-indigo-600 dark:text-indigo-300">
                      <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>PRO PLUS badge &amp; priority annual identity</span>
                    </li>
                  )}
                </ul>
              </div>

              {isCurrent ? (
                <button
                  type="button"
                  onClick={() => statusCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                  className={`w-full py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                    isPaid
                      ? 'bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border-[var(--border-default)] text-[var(--text-primary)]'
                      : 'bg-[var(--bg-secondary)] border-[var(--border-default)] text-[var(--text-muted)]'
                  }`}
                >
                  {isPaid ? 'Manage Subscription' : 'Current Plan'}
                </button>
              ) : isPaid ? (
                <button
                  type="button"
                  disabled={
                    isBlockedDowngrade ||
                    checkoutState.phase === 'creating_order' ||
                    checkoutState.phase === 'verifying'
                  }
                  onClick={() =>
                    setConfirmAction({
                      type: 'upgrade',
                      planCode: plan.code as 'pro_monthly' | 'pro_yearly',
                      planName: plan.name,
                      price: `${plan.displayPriceInr} / ${plan.billingPeriodLabel}`,
                    })
                  }
                  className={`w-full py-2.5 rounded-xl text-white text-xs font-bold shadow-md transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 ${
                    isProPlusCard
                      ? 'bg-gradient-to-r from-violet-600 via-indigo-600 to-amber-500 hover:brightness-110 shadow-indigo-600/20'
                      : 'bg-gradient-to-r from-[#2563EB] to-[#0284C7] hover:brightness-110 shadow-[#2563EB]/20'
                  }`}
                >
                  <span>
                    {isBlockedDowngrade
                      ? 'Included in Pro Plus'
                      : isPro
                        ? `Switch to ${plan.name} (${plan.displayPriceInr})`
                        : `Upgrade to ${plan.name} (${plan.displayPriceInr})`}
                  </span>
                  {!isBlockedDowngrade && <ArrowUpRight className="w-3.5 h-3.5" />}
                </button>
              ) : (
                <div className="w-full py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-center text-xs font-semibold text-[var(--text-muted)]">
                  Base Plan
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Razorpay Security Bar */}
      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 text-[var(--text-secondary)]">
          <ShieldCheck className="w-4 h-4 text-[#2563EB] dark:text-[#38BDF8] shrink-0" />
          <span>
            Encrypted checkout via <strong>Razorpay</strong>. Plans activate automatically only after server-side signature and capture verification.
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-[var(--text-muted)] shrink-0">
          <CreditCard className="w-3.5 h-3.5" />
          <span>Cards</span>
          <span>·</span>
          <Smartphone className="w-3.5 h-3.5" />
          <span>UPI / GPay / PhonePe / Paytm</span>
        </div>
      </div>

      {/* Subscription Status & Payment History */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Subscription Status Dashboard */}
        <div
          ref={statusCardRef}
          className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#2563EB] dark:text-[#38BDF8]" />
              <span>Subscription Status</span>
            </h3>
            {status?.subscription && <StatusPill status={status.subscription.status} />}
          </div>

          {status?.subscription ? (
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between items-center py-1 border-b border-[var(--border-default)]">
                <span className="text-[var(--text-muted)]">Current Plan</span>
                <span className="font-bold text-[var(--text-primary)]">
                  {status.subscription.plan?.name || currentPlanName}
                </span>
              </div>
              <div className="flex justify-between items-center py-1 border-b border-[var(--border-default)]">
                <span className="text-[var(--text-muted)]">Billing Period</span>
                <span className="font-semibold text-[var(--text-primary)]">{activeBillingPeriod}</span>
              </div>
              <div className="flex justify-between items-center py-1 border-b border-[var(--border-default)]">
                <span className="text-[var(--text-muted)]">Purchase Date</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {new Date(status.subscription.startsAt).toLocaleDateString('en-IN')}
                </span>
              </div>
              <div className="flex justify-between items-center py-1 border-b border-[var(--border-default)]">
                <span className="text-[var(--text-muted)]">
                  {status.subscription.status === 'cancelled' ? 'Access Expires On' : 'Next Renewal / Expiry'}
                </span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {new Date(status.subscription.expiresAt).toLocaleDateString('en-IN')}
                </span>
              </div>
              {latestCapturedPayment && (
                <>
                  <div className="flex justify-between items-center py-1 border-b border-[var(--border-default)]">
                    <span className="text-[var(--text-muted)]">Amount Paid</span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {formatInr(latestCapturedPayment.amount)} {latestCapturedPayment.currency}
                    </span>
                  </div>
                  <div className="flex justify-between items-center py-1 border-b border-[var(--border-default)]">
                    <span className="text-[var(--text-muted)]">Payment Status</span>
                    <StatusPill status={latestCapturedPayment.status} />
                  </div>
                  <div className="flex justify-between items-center py-1">
                    <span className="text-[var(--text-muted)]">Reference</span>
                    <span className="font-mono text-[11px] text-[var(--text-secondary)] truncate max-w-[160px]">
                      {latestCapturedPayment.razorpayPaymentId || latestCapturedPayment.razorpayOrderId}
                    </span>
                  </div>
                </>
              )}

              {status.subscription.status === 'active' && (
                <button
                  type="button"
                  onClick={() => setConfirmAction({ type: 'cancel' })}
                  disabled={cancelling}
                  className="w-full mt-2 py-2.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/15 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-bold transition-colors cursor-pointer"
                >
                  {cancelling ? 'Cancelling...' : 'Cancel Renewal'}
                </button>
              )}
              {status.subscription.status === 'cancelled' && (
                <p className="text-[11px] text-amber-600 dark:text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-xl p-2.5">
                  Renewal cancelled. Your paid features remain active until{' '}
                  {new Date(status.subscription.expiresAt).toLocaleDateString('en-IN')}.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2 text-xs text-[var(--text-muted)]">
              <p>You are currently on the <strong>Free</strong> plan.</p>
              <p>Upgrade to <strong>CortexCode Pro</strong> or <strong>CortexCode Pro Plus</strong> above to unlock higher daily AI limits, advanced models, and deep GitHub audits.</p>
            </div>
          )}
        </div>

        {/* Payment History & Invoices */}
        <div className="lg:col-span-2 p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
          <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Receipt className="w-4 h-4 text-[#2563EB] dark:text-[#38BDF8]" />
            <span>Payment History &amp; Invoices</span>
          </h3>

          {!status?.payments || status.payments.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)] border border-dashed border-[var(--border-default)] rounded-xl">
              No payment transactions recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-default)] text-[var(--text-muted)]">
                    <th className="py-2.5 pr-3 font-semibold">Order / Payment ID</th>
                    <th className="py-2.5 pr-3 font-semibold">Plan</th>
                    <th className="py-2.5 pr-3 font-semibold">Amount</th>
                    <th className="py-2.5 pr-3 font-semibold">Status</th>
                    <th className="py-2.5 pr-3 font-semibold">Date</th>
                    <th className="py-2.5 text-right font-semibold">Invoice</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {status.payments.map((p) => (
                    <tr key={p.id} className="hover:bg-[var(--bg-hover)]/50 transition-colors">
                      <td className="py-2.5 pr-3 font-mono text-[11px] text-[var(--text-primary)]">
                        <div>{p.razorpayOrderId}</div>
                        {p.razorpayPaymentId && (
                          <div className="text-[10px] text-[var(--text-muted)]">{p.razorpayPaymentId}</div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 font-medium text-[var(--text-secondary)]">
                        {p.plan?.name || getPlanDisplayName(p.plan?.code, true)}
                      </td>
                      <td className="py-2.5 pr-3 font-bold text-[var(--text-primary)] whitespace-nowrap">
                        {formatInr(p.amount)} {p.currency}
                      </td>
                      <td className="py-2.5 pr-3">
                        <StatusPill status={p.status} />
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-muted)] whitespace-nowrap">
                        {new Date(p.capturedAt || p.createdAt).toLocaleDateString('en-IN')}
                      </td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedInvoice(p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-primary)] cursor-pointer"
                        >
                          <Receipt className="w-3 h-3" />
                          <span>Receipt</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Confirmation Modal */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-6 shadow-2xl space-y-4">
            <h3 className="text-base font-bold text-[var(--text-primary)]">
              {confirmAction.type === 'cancel' ? 'Cancel Subscription Renewal?' : `Confirm ${confirmAction.planName}`}
            </h3>
            <p className="text-xs text-[var(--text-muted)] leading-relaxed">
              {confirmAction.type === 'cancel'
                ? 'Your paid access will remain active until the end of your current billing period, after which your account will move back to the Free plan.'
                : `You are about to open Razorpay Checkout for ${confirmAction.planName} (${confirmAction.price}). Your plan will activate automatically once payment capture is verified.`}
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="px-4 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
              >
                Keep Current
              </button>
              {confirmAction.type === 'cancel' ? (
                <button
                  type="button"
                  onClick={handleCancelSubscription}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                >
                  Confirm Cancellation
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleUpgrade(confirmAction.planCode)}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
                >
                  Continue to Razorpay
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Invoice / Receipt Modal */}
      {selectedInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--border-default)] pb-3">
              <div className="flex items-center gap-3">
                <img
                  src="/logo.jpg"
                  alt="CortexCode"
                  className="w-9 h-9 rounded-xl object-cover border border-[var(--border-default)]"
                />
                <div>
                  <h3 className="text-base font-bold text-[var(--text-primary)]">CortexCode Payment Receipt</h3>
                  <p className="text-[11px] font-mono text-[var(--text-muted)]">
                    CC-INV-{selectedInvoice.id.replace(/-/g, '').slice(0, 8).toUpperCase()}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedInvoice(null)}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)] cursor-pointer"
                aria-label="Close receipt"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Customer</span>
                <span className="font-semibold text-[var(--text-primary)]">{user?.name || 'CortexCode Customer'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Account Email</span>
                <span className="font-medium text-[var(--text-secondary)]">{user?.email || 'Authenticated User'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Plan</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {selectedInvoice.plan?.name || getPlanDisplayName(selectedInvoice.plan?.code, true)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Billing Period</span>
                <span className="font-medium text-[var(--text-primary)]">
                  {selectedInvoice.plan?.code === 'pro_yearly' || selectedInvoice.amount >= 400000
                    ? 'Yearly (365 days)'
                    : 'Monthly (30 days)'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Amount Paid</span>
                <span className="font-bold text-[var(--text-primary)]">
                  {formatInr(selectedInvoice.amount)} {selectedInvoice.currency}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Status</span>
                <StatusPill status={selectedInvoice.status} />
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Method</span>
                <span className="uppercase font-medium text-[var(--text-primary)]">{selectedInvoice.method || 'Razorpay'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Order ID</span>
                <span className="font-mono text-[11px] text-[var(--text-primary)]">{selectedInvoice.razorpayOrderId}</span>
              </div>
              {selectedInvoice.razorpayPaymentId && (
                <div className="flex justify-between">
                  <span className="text-[var(--text-muted)]">Payment ID</span>
                  <span className="font-mono text-[11px] text-[var(--text-primary)]">{selectedInvoice.razorpayPaymentId}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Payment Date</span>
                <span className="text-[var(--text-primary)]">
                  {new Date(selectedInvoice.capturedAt || selectedInvoice.createdAt).toLocaleString('en-IN')}
                </span>
              </div>
              <p className="text-[10px] text-[var(--text-muted)] pt-2 border-t border-[var(--border-default)]">
                Tax note: No separate GST/tax breakdown calculated on this transaction.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--border-default)]">
              <a
                href={`/api/billing/invoices/${encodeURIComponent(selectedInvoice.id)}/pdf`}
                download={`CC-INV-${selectedInvoice.id.replace(/-/g, '').slice(0, 8).toUpperCase()}.pdf`}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download PDF</span>
              </a>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-primary)] text-xs font-semibold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
