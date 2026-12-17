'use client';

import React from 'react';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { SettingsCenter } from '@/features/settings/SettingsCenter';

export default function SettingsPage() {
  return (
    <ProtectedRoute>
      <DashboardShell
        title="Settings"
        subtitle="Manage your account, appearance, AI workspace, security, and billing"
      >
        <SettingsCenter />
      </DashboardShell>
    </ProtectedRoute>
  );
}
