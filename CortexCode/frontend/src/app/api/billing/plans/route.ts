import { NextResponse } from 'next/server';

const FALLBACK_PLANS = [
  {
    code: 'free',
    name: 'CortexCode Free',
    description: 'Essential AI developer workspace for everyday coding and exploration.',
    priceInrPaise: 0,
    displayPriceInr: '₹0',
    billingPeriodLabel: 'Forever Free',
    billingPeriodDays: 0,
    features: {
      dailyAiMessages: 25,
      monthlyResumeAnalyses: 2,
      monthlyMockInterviews: 3,
      maxDocSizeMb: 5,
      advancedModels: false,
      githubDeepAudit: false,
      priorityProcessing: false,
      proAnalytics: false,
    },
  },
  {
    code: 'pro_monthly',
    name: 'CortexCode Pro Monthly',
    description: 'Full AI power, higher limits, advanced models, deep GitHub audits & career tools.',
    priceInrPaise: 49900,
    displayPriceInr: '₹499',
    billingPeriodLabel: 'per month (30 days, manual renewal)',
    billingPeriodDays: 30,
    features: {
      dailyAiMessages: 500,
      monthlyResumeAnalyses: 50,
      monthlyMockInterviews: 50,
      maxDocSizeMb: 25,
      advancedModels: true,
      githubDeepAudit: true,
      priorityProcessing: true,
      proAnalytics: true,
    },
  },
  {
    code: 'pro_yearly',
    name: 'CortexCode Pro Yearly',
    description: 'Best value — 20% savings with a full year of CortexCode Pro access.',
    priceInrPaise: 479000,
    displayPriceInr: '₹4,790',
    billingPeriodLabel: 'per year (365 days, manual renewal)',
    billingPeriodDays: 365,
    features: {
      dailyAiMessages: 500,
      monthlyResumeAnalyses: 50,
      monthlyMockInterviews: 50,
      maxDocSizeMb: 25,
      advancedModels: true,
      githubDeepAudit: true,
      priorityProcessing: true,
      proAnalytics: true,
    },
  },
];

export async function GET() {
  const backendUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`${backendUrl}/api/billing/plans`, {
      signal: controller.signal,
      cache: 'no-store',
    });
    clearTimeout(timer);
    if (res.ok) {
      const json = await res.json();
      return NextResponse.json(json);
    }
  } catch {
    // Express backend offline; return authoritative Free/Pro catalog with configured=false
  }

  const keyId = process.env.RAZORPAY_KEY_ID?.trim() || '';
  return NextResponse.json({
    success: true,
    data: {
      plans: FALLBACK_PLANS,
      gateway: {
        provider: 'razorpay',
        configured: Boolean(keyId && process.env.RAZORPAY_KEY_SECRET?.trim()),
        mode: keyId.startsWith('rzp_live_') ? 'live' : 'test',
        supportedMethods: ['card', 'upi', 'netbanking', 'wallet'],
      },
    },
  });
}
