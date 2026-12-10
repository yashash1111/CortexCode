'use client';

import React, { useEffect, useState } from 'react';
import {
  Crown,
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
} from 'lucide-react';
import { useAuth } from '@/providers/AuthProvider';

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
    plan?: { code: string; name: string };
  } | null;
  payments: Array<{
    id: string;
    razorpayOrderId: string;
    razorpayPaymentId?: string | null;
    amount: number;
    currency: string;
    method?: string | null;
    status: string;
    failureReason?: string | null;
    createdAt: string;
    plan?: { code: string; name: string };
  }>;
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

export default function BillingDashboard() {
  const { setUserProfile } = useAuth();
  const [plans, setPlans] = useState<PlanItem[]>([]);
  const [gatewayInfo, setGatewayInfo] = useState<{
    configured: boolean;
    mode: string;
    supportedMethods: string[];
  }>({ configured: false, mode: 'test', supportedMethods: [] });
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkoutState, setCheckoutState] = useState<{
    phase: 'idle' | 'creating_order' | 'awaiting_payment' | 'verifying' | 'success' | 'failed' | 'cancelled';
    message?: string;
    planCode?: 'pro_monthly' | 'pro_yearly';
  }>({ phase: 'idle' });
  const [cancelling, setCancelling] = useState(false);

  const loadBilling = async () => {
    setLoading(true);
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
          setUserProfile({ entitlement: statusJson.data.entitlement });
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBilling();
  }, []);

  const handleUpgrade = async (planCode: 'pro_monthly' | 'pro_yearly') => {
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
          orderJson?.error?.message ||
            'Payment gateway is unavailable. Ensure Express backend & Razorpay keys are configured.'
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
        prefill: {
          ...(orderData.prefill || {}),
          ...(gatewayInfo.mode === 'test' && !orderData.prefill?.contact
            ? { contact: '9999999999', email: orderData.prefill?.email || 'test@cortexcode.ai' }
            : {}),
        },
        ...(gatewayInfo.mode === 'test'
          ? {
              config: {
                display: {
                  blocks: {
                    cards: {
                      name: 'Cards & NetBanking (Domestic Test Card: 4012 0010 3714 1112)',
                      instruments: [{ method: 'card' }, { method: 'netbanking' }, { method: 'wallet' }],
                    },
                    upi_collect: {
                      name: 'UPI ID (Test: success@razorpay)',
                      instruments: [{ method: 'upi', flows: ['collect'] }],
                    },
                  },
                  sequence: ['block.cards', 'block.upi_collect'],
                  preferences: { show_default_blocks: false },
                },
              },
            }
          : {}),
        theme: { color: '#2563EB' },
        modal: {
          ondismiss: () => {
            setCheckoutState({
              phase: 'cancelled',
              planCode,
              message: 'Checkout was closed before payment completion. Your account remains on the Free tier.',
            });
          },
        },
        handler: async (response: Record<string, unknown>) => {
          setCheckoutState({
            phase: 'verifying',
            planCode,
            message: 'Verifying payment signature & capture status with CortexCode backend...',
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
              throw new Error(
                verifyJson?.error?.message || 'Payment signature verification failed. Pro was not activated.'
              );
            }

            await loadBilling();
            setCheckoutState({
              phase: 'success',
              planCode,
              message: 'Payment verified and captured! CortexCode Pro is now active on your account.',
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
          message: String(errObj.description || 'Payment failed at gateway. Your account remains Free.'),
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
      await loadBilling();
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
      <div className="flex items-center justify-center py-20 text-xs text-[var(--text-muted)] gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-[#2563EB]" />
        <span>Loading CortexCode Pro &amp; Billing...</span>
      </div>
    );
  }

  const isPro = Boolean(status?.entitlement?.isPro);

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12 animate-auth-card">
      {/* Header */}
      <div className="relative overflow-hidden p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="absolute -top-20 -right-20 w-64 h-64 rounded-full bg-[#2563EB]/10 blur-3xl pointer-events-none" />
        <div className="relative flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-white shadow-lg shadow-[#2563EB]/25 shrink-0">
            <Crown className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-xl font-bold text-[var(--text-primary)]">CortexCode Pro &amp; Subscriptions</h1>
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                  isPro
                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                    : 'bg-[var(--bg-secondary)] text-[var(--text-muted)] border-[var(--border-default)]'
                }`}
              >
                {isPro ? 'PRO MEMBER' : 'FREE TIER'}
              </span>
            </div>
            <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-0.5">
              Verified Razorpay INR checkout supporting Cards, UPI, Google Pay, PhonePe &amp; Paytm
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={loadBilling}
          className="relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5 text-[#38BDF8]" />
          <span>Refresh Entitlement</span>
        </button>
      </div>

      {/* Merchant Config Notice */}
      {!gatewayInfo.configured ? (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <strong className="font-semibold">Razorpay Merchant Keys Required for Live Checkout:</strong>{' '}
            Set <code>RAZORPAY_KEY_ID</code>, <code>RAZORPAY_KEY_SECRET</code>, and{' '}
            <code>RAZORPAY_WEBHOOK_SECRET</code> in <code>backend/api/.env</code> and run the Express API server. Pro
            access is only activated after authoritative Razorpay verification.
          </div>
        </div>
      ) : gatewayInfo.mode === 'test' ? (
        <div className="p-4 rounded-2xl bg-[#2563EB]/10 border border-[#2563EB]/30 text-xs text-[#E2E8F0] flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
          <div>
            <strong className="font-semibold text-[#38BDF8]">Razorpay Test Mode Active:</strong>{' '}
            Test-mode QR codes cannot be scanned with real GPay/PhonePe/Paytm apps (real UPI apps require{' '}
            <code>rzp_live_...</code> keys after merchant KYC). To test UPI in Test Mode, enter{' '}
            <code className="px-1.5 py-0.5 rounded bg-white/10 text-[#38BDF8]">success@razorpay</code> in the UPI ID
            field, or use a Razorpay test card.
          </div>
        </div>
      ) : null}

      {/* Checkout Status Banner */}
      {checkoutState.phase !== 'idle' && checkoutState.message && (
        <div
          className={`p-4 rounded-2xl border text-xs flex items-center justify-between gap-3 ${
            checkoutState.phase === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
              : checkoutState.phase === 'failed'
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-400'
                : checkoutState.phase === 'cancelled'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                  : 'bg-[#2563EB]/10 border-[#2563EB]/30 text-[#38BDF8]'
          }`}
        >
          <div className="flex items-center gap-2">
            {checkoutState.phase === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : checkoutState.phase === 'failed' ? (
              <XCircle className="w-4 h-4 shrink-0" />
            ) : (
              <Clock className="w-4 h-4 shrink-0" />
            )}
            <span>{checkoutState.message}</span>
          </div>
          {checkoutState.phase === 'failed' && checkoutState.planCode && (
            <button
              type="button"
              onClick={() => handleUpgrade(checkoutState.planCode!)}
              className="px-3 py-1 rounded-lg bg-[#2563EB] text-white font-semibold shrink-0 cursor-pointer"
            >
              Retry Payment
            </button>
          )}
        </div>
      )}

      {/* Pricing Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {plans.map((plan) => {
          const isCurrent =
            (plan.code === 'free' && !isPro) ||
            (isPro && status?.entitlement?.planCode === plan.code);
          const isPopular = plan.code === 'pro_yearly';
          const isPaid = plan.code !== 'free';

          return (
            <div
              key={plan.code}
              className={`relative p-6 rounded-2xl bg-[var(--bg-card)] border flex flex-col justify-between gap-5 ${
                isPopular ? 'border-[#2563EB] shadow-lg shadow-[#2563EB]/10' : 'border-[var(--border-default)]'
              }`}
            >
              {isPopular && (
                <span className="absolute -top-3 right-5 px-3 py-0.5 rounded-full bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] text-white text-[10px] font-bold shadow-sm">
                  SAVE 20%
                </span>
              )}

              <div className="space-y-3">
                <div>
                  <h2 className="text-base font-bold text-[var(--text-primary)]">{plan.name}</h2>
                  <p className="text-xs text-[var(--text-muted)] mt-1">{plan.description}</p>
                </div>

                <div>
                  <span className="text-3xl font-black text-[var(--text-primary)]">{plan.displayPriceInr}</span>
                  <span className="text-xs text-[var(--text-muted)] ml-1.5">{plan.billingPeriodLabel}</span>
                </div>

                <ul className="space-y-2 pt-2 border-t border-[var(--border-default)] text-xs text-[var(--text-secondary)]">
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>{plan.features.dailyAiMessages} AI chat messages / day</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>{plan.features.monthlyResumeAnalyses} AI resume analyses / month</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>{plan.features.monthlyMockInterviews} AI mock interviews / month</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span>Up to {plan.features.maxDocSizeMb} MB document RAG uploads</span>
                  </li>
                  <li className="flex items-center gap-2">
                    <CheckCircle2
                      className={`w-3.5 h-3.5 shrink-0 ${
                        plan.features.advancedModels ? 'text-emerald-500' : 'text-[var(--text-muted)] opacity-40'
                      }`}
                    />
                    <span className={plan.features.advancedModels ? '' : 'opacity-50'}>
                      Advanced AI models &amp; deep GitHub audits
                    </span>
                  </li>
                </ul>
              </div>

              {isPaid ? (
                <button
                  type="button"
                  disabled={
                    isCurrent ||
                    checkoutState.phase === 'creating_order' ||
                    checkoutState.phase === 'verifying'
                  }
                  onClick={() => handleUpgrade(plan.code as 'pro_monthly' | 'pro_yearly')}
                  className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] hover:from-[#1D4ED8] hover:to-[#0284C7] disabled:opacity-50 text-white text-xs font-bold shadow-md cursor-pointer"
                >
                  {isCurrent ? 'Active Plan' : `Upgrade with Razorpay (${plan.displayPriceInr})`}
                </button>
              ) : (
                <div className="w-full py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-center text-xs font-semibold text-[var(--text-muted)]">
                  {isCurrent ? 'Current Plan (Free)' : 'Included Base Tier'}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Supported Indian Payment Methods */}
      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 text-[var(--text-secondary)]">
          <ShieldCheck className="w-4 h-4 text-[#38BDF8] shrink-0" />
          <span>
            Secured by <strong>Razorpay</strong> ({gatewayInfo.mode.toUpperCase()} mode). Supports Credit/Debit Cards,
            UPI, Google Pay, PhonePe &amp; Paytm subject to merchant eligibility.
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

      {/* Active Subscription & Payment History */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
          <h3 className="text-sm font-bold text-[var(--text-primary)]">Subscription Status</h3>
          {status?.subscription ? (
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Plan</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {status.subscription.plan?.name || status.entitlement.planCode}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Status</span>
                <span className="font-semibold capitalize text-emerald-400">{status.subscription.status}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Valid Until</span>
                <span className="font-semibold text-[var(--text-primary)]">
                  {new Date(status.subscription.expiresAt).toLocaleDateString()}
                </span>
              </div>
              {status.subscription.status === 'active' && (
                <button
                  type="button"
                  onClick={handleCancelSubscription}
                  disabled={cancelling}
                  className="w-full mt-2 py-2 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-semibold cursor-pointer"
                >
                  {cancelling ? 'Cancelling...' : 'Cancel Renewal'}
                </button>
              )}
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">
              No active Pro subscription. Upgrade above to unlock CortexCode Pro features.
            </p>
          )}
        </div>

        <div className="lg:col-span-2 p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
          <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Receipt className="w-4 h-4 text-[#38BDF8]" /> Payment History &amp; Invoices
          </h3>
          {!status?.payments || status.payments.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">No payment transactions recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-default)] text-[var(--text-muted)]">
                    <th className="py-2 pr-3">Order ID</th>
                    <th className="py-2 pr-3">Plan</th>
                    <th className="py-2 pr-3">Amount</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {status.payments.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 pr-3 font-mono text-[11px] text-[var(--text-primary)]">
                        {p.razorpayOrderId}
                      </td>
                      <td className="py-2 pr-3 text-[var(--text-secondary)]">{p.plan?.name || 'Pro'}</td>
                      <td className="py-2 pr-3 font-semibold text-[var(--text-primary)]">
                        ₹{(p.amount / 100).toFixed(0)} {p.currency}
                      </td>
                      <td className="py-2 pr-3 capitalize">{p.status}</td>
                      <td className="py-2 text-[var(--text-muted)]">
                        {new Date(p.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
