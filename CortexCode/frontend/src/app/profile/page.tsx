'use client';

import React from 'react';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { ProfilePageContent } from '@/features/profile/ProfilePageContent';

export default function ProfilePage() {
  return (
    <ProtectedRoute>
      <DashboardShell
        title="Profile"
        subtitle="Manage your developer identity, skills, activity, and visibility"
      >
        <ProfilePageContent />
      </DashboardShell>
    </ProtectedRoute>
  );
}
