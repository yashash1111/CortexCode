'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Menu,
  X,
  ArrowUpRight,
  Layers,
  Shield,
  User,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { useAuth } from '@/providers/AuthProvider';
import SubscriptionBadge from '@/components/SubscriptionBadge';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';

export function DashboardShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  const renderSidebar = (isMobile: boolean) => {
    const isCollapsed = !isMobile && collapsed;
    return (
      <div className="flex flex-col h-full">
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-[var(--sidebar-border)]">
          <Link href="/workspace" className={`flex items-center gap-2.5 group min-w-0 ${isCollapsed ? 'mx-auto' : ''}`}>
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 p-[1px] shadow-md shadow-violet-600/20 shrink-0">
              <img
                src="/logo.jpg"
                alt="CortexCode"
                className="w-full h-full rounded-[11px] object-cover"
              />
            </div>
            {!isCollapsed && (
              <>
                <span className="text-sm font-bold tracking-tight text-[var(--text-primary)] truncate">
                  CortexCode
                </span>
                <SubscriptionBadge
                  isPro={user?.entitlement?.isPro}
                  planCode={user?.entitlement?.planCode}
                  size="xs"
                />
              </>
            )}
          </Link>
          {isMobile ? (
            <button
              onClick={() => setMobileOpen(false)}
              className="p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              aria-label="Close sidebar"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            !isCollapsed && (
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                title="Collapse sidebar"
                aria-label="Collapse sidebar"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            )
          )}
        </div>

        {isCollapsed && (
          <div className="px-2 pt-3 flex justify-center">
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        <nav className="flex-1 p-2.5 space-y-1">
          <div className="space-y-1">
            <Link
              href="/profile"
              title={isCollapsed ? 'Profile' : undefined}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center ${isCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'} py-2 rounded-lg text-xs font-medium transition-colors ${
                pathname.startsWith('/profile')
                  ? 'bg-[var(--sidebar-item-active)] text-[var(--accent-primary)] border border-[var(--accent-border)] font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)]'
              }`}
            >
              <User className="w-3.5 h-3.5 shrink-0" />
              {!isCollapsed && <span>Profile</span>}
            </Link>
            {user?.role === 'ADMIN' && (
              <Link
                href="/admin/ai-providers"
                title={isCollapsed ? 'AI Providers (Admin)' : undefined}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center ${isCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'} py-2 rounded-lg text-xs font-medium transition-colors ${
                  pathname.startsWith('/admin/ai-providers')
                    ? 'bg-[var(--sidebar-item-active)] text-[var(--accent-primary)] border border-[var(--accent-border)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)]'
                }`}
              >
                <Shield className="w-3.5 h-3.5 shrink-0" />
                {!isCollapsed && <span>AI Providers (Admin)</span>}
              </Link>
            )}
            <Link
              href="/workspace"
              title={isCollapsed ? 'Legacy Workspaces' : undefined}
              className={`flex items-center ${isCollapsed ? 'justify-center px-2' : 'justify-between px-3'} py-2 rounded-lg text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] transition-colors`}
            >
              <span className="flex items-center gap-2">
                <Layers className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                {!isCollapsed && <span>Legacy Workspaces</span>}
              </span>
              {!isCollapsed && <ArrowUpRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />}
            </Link>
          </div>
        </nav>

        {!isCollapsed && (
          <div className="p-3 border-t border-[var(--sidebar-border)] space-y-2.5">
            {user ? (
              <div className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[var(--text-primary)] truncate">{user.name}</div>
                  <div className="text-[11px] text-[var(--text-muted)] truncate">{user.email}</div>
                </div>
                <Link
                  href="/logout"
                  className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] px-2 py-1 rounded hover:bg-[var(--bg-hover)] transition-colors"
                >
                  Sign out
                </Link>
              </div>
            ) : (
              <Link
                href="/login"
                className="block w-full text-center px-3 py-2 rounded-lg bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold transition-colors"
              >
                Sign In
              </Link>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-primary)] flex">
      <aside className={`hidden lg:block shrink-0 border-r border-[var(--sidebar-border)] bg-[var(--sidebar-bg)] transition-all duration-200 ${collapsed ? 'w-[72px]' : 'w-60'}`}>
        {renderSidebar(false)}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[var(--bg-overlay)] backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 bg-[var(--sidebar-bg)] border-r border-[var(--sidebar-border)] h-full shadow-xl">
            {renderSidebar(true)}
          </aside>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col cortex-ambient-bg">
        <header className="h-14 px-4 sm:px-6 border-b border-[var(--border-default)] flex items-center justify-between gap-3 bg-[var(--header-bg)] backdrop-blur-xl sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold text-[var(--text-primary)] truncate">{title}</h1>
              {subtitle && <p className="text-xs text-[var(--text-muted)] truncate">{subtitle}</p>}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {actions}
            <ThemeSwitcher />
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
