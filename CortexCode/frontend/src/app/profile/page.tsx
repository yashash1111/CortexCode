'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { ProfilePageContent } from '@/features/profile/ProfilePageContent';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import UserAvatarDropdown from '@/components/UserAvatarDropdown';

export default function ProfilePage() {
  return (
    <ProtectedRoute>
      <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-primary)] flex flex-col cortex-ambient-bg">
        <header className="h-14 px-4 sm:px-6 border-b border-[var(--border-default)] flex items-center justify-between gap-3 bg-[var(--header-bg)] backdrop-blur-xl sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/workspace"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-secondary)] transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Workspace</span>
            </Link>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                Account &amp; Workspace Center
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <ThemeSwitcher />
            <UserAvatarDropdown variant="workspace" />
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto">
          <ProfilePageContent />
        </main>
      </div>
    </ProtectedRoute>
  );
}
