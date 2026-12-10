'use client';

import React from 'react';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { DashboardShell } from '@/components/layout/DashboardShell';
import BillingDashboard from '@/features/billing/BillingDashboard';

export default function BillingPage() {
  return (
    <ProtectedRoute>
      <DashboardShell
        title="CortexCode Pro & Billing"
        subtitle="Manage your subscription, Razorpay INR payments, invoices, and Pro entitlements"
      >
        <BillingDashboard />
      </DashboardShell>
    </ProtectedRoute>
  );
}
