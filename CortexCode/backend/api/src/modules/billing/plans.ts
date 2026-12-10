export interface PlanFeatures {
  dailyAiMessages: number;
  monthlyResumeAnalyses: number;
  monthlyMockInterviews: number;
  maxDocSizeMb: number;
  advancedModels: boolean;
  githubDeepAudit: boolean;
  priorityProcessing: boolean;
  proAnalytics: boolean;
}

export interface PlanDefinition {
  code: 'free' | 'pro_monthly' | 'pro_yearly';
  name: string;
  description: string;
  priceInrPaise: number;
  displayPriceInr: string;
  billingPeriodLabel: string;
  billingPeriodDays: number;
  features: PlanFeatures;
}

export const FREE_FEATURES: PlanFeatures = {
  dailyAiMessages: 25,
  monthlyResumeAnalyses: 2,
  monthlyMockInterviews: 3,
  maxDocSizeMb: 5,
  advancedModels: false,
  githubDeepAudit: false,
  priorityProcessing: false,
  proAnalytics: false,
};

export const PRO_FEATURES: PlanFeatures = {
  dailyAiMessages: 500,
  monthlyResumeAnalyses: 50,
  monthlyMockInterviews: 50,
  maxDocSizeMb: 25,
  advancedModels: true,
  githubDeepAudit: true,
  priorityProcessing: true,
  proAnalytics: true,
};

export const SUBSCRIPTION_PLANS: Record<PlanDefinition['code'], PlanDefinition> = {
  free: {
    code: 'free',
    name: 'CortexCode Free',
    description: 'Essential AI developer workspace for everyday coding and exploration.',
    priceInrPaise: 0,
    displayPriceInr: '₹0',
    billingPeriodLabel: 'Forever Free',
    billingPeriodDays: 0,
    features: FREE_FEATURES,
  },
  pro_monthly: {
    code: 'pro_monthly',
    name: 'CortexCode Pro Monthly',
    description: 'Full AI power, higher limits, advanced models, deep GitHub audits & career tools.',
    priceInrPaise: 49900, // ₹499.00 INR
    displayPriceInr: '₹499',
    billingPeriodLabel: 'per month (30 days, manual renewal)',
    billingPeriodDays: 30,
    features: PRO_FEATURES,
  },
  pro_yearly: {
    code: 'pro_yearly',
    name: 'CortexCode Pro Yearly',
    description: 'Best value — 20% savings with a full year of CortexCode Pro access.',
    priceInrPaise: 479000, // ₹4,790.00 INR
    displayPriceInr: '₹4,790',
    billingPeriodLabel: 'per year (365 days, manual renewal)',
    billingPeriodDays: 365,
    features: PRO_FEATURES,
  },
};
