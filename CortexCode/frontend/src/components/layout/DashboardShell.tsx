'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Menu,
  X,
  Layers,
  Shield,
  User,
  Settings,
  CreditCard,
  LogOut,
  LogIn,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { useAuth } from '@/providers/AuthProvider';
import SubscriptionBadge from '@/components/SubscriptionBadge';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import NotificationBell from '@/components/NotificationBell';
import UserAvatarDropdown from '@/components/UserAvatarDropdown';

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

  const isAdmin =
    user?.role === 'ADMIN' ||
    user?.role === 'SUPER_ADMIN' ||
    user?.email?.toLowerCase() === 'yashashyashash1@gmail.com';

  const navItems = [
    { href: '/workspace', label: 'Workspace', icon: Layers, active: pathname.startsWith('/workspace') },
    { href: '/profile', label: 'Profile', icon: User, active: pathname.startsWith('/profile') },
    { href: '/settings', label: 'Settings', icon: Settings, active: pathname.startsWith('/settings') },
    { href: '/billing', label: 'Billing & Plans', icon: CreditCard, active: pathname.startsWith('/billing') },
    ...(isAdmin
      ? [{ href: '/admin', label: 'Admin Dashboard', icon: Shield, active: pathname.startsWith('/admin') }]
      : []),
  ];

  const firstLetter = (user?.name || user?.email || 'U').trim().charAt(0).toUpperCase();

  const renderSidebar = (isMobile: boolean) => {
    const isCollapsed = !isMobile && collapsed;
    return (
      <div className="flex flex-col h-full bg-[var(--sidebar-bg)] text-[var(--text-primary)]">
        {/* Top Brand Row */}
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-[var(--sidebar-border)] shrink-0">
          <Link
            href="/workspace"
            onClick={() => setMobileOpen(false)}
            className={`flex items-center gap-2.5 min-w-0 ${isCollapsed ? 'mx-auto' : ''}`}
          >
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 p-[1px] shadow-sm shrink-0">
              <img
                src="/logo.jpg"
                alt="CortexCode"
                className="w-full h-full rounded-[11px] object-cover"
              />
            </div>
            {!isCollapsed && (
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm font-bold tracking-tight text-[var(--text-primary)] truncate">
                  CortexCode
                </span>
                <SubscriptionBadge
                  isPro={user?.entitlement?.isPro}
                  planCode={user?.entitlement?.planCode}
                  size="xs"
                />
              </div>
            )}
          </Link>

          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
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
          <div className="px-2 pt-3 flex justify-center shrink-0">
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

        {/* Independently Scrollable Nav Area */}
        <nav className="flex-1 overflow-y-auto p-2.5 space-y-1 custom-scrollbar">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                title={isCollapsed ? item.label : undefined}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center ${isCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'} py-2.5 rounded-xl text-xs font-medium transition-colors ${
                  item.active
                    ? 'bg-[var(--sidebar-item-active)] text-[var(--accent-primary)] border border-[var(--accent-border)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--sidebar-item-hover)] border border-transparent'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!isCollapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        {/* Pinned Bottom Account / Sign-in Section (never clipped) */}
        <div className="p-3 border-t border-[var(--sidebar-border)] bg-[var(--sidebar-bg)] shrink-0">
          {user ? (
            isCollapsed ? (
              <div className="flex flex-col items-center gap-2">
                <Link
                  href="/profile"
                  title={`${user.name || 'Account'} (${user.email})`}
                  className="w-9 h-9 rounded-full overflow-hidden bg-[var(--btn-primary-bg)] flex items-center justify-center text-xs font-bold text-[var(--btn-primary-text)]"
                >
                  {user.avatarUrl ? (
                    <img src={user.avatarUrl} alt={user.name || 'Avatar'} className="w-full h-full object-cover" />
                  ) : (
                    firstLetter
                  )}
                </Link>
                <Link
                  href="/logout"
                  title="Sign out"
                  aria-label="Sign out"
                  className="p-2 rounded-lg text-[var(--text-muted)] hover:text-[var(--status-error)] hover:bg-[var(--status-error-bg)] transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                </Link>
              </div>
            ) : (
              <div className="rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] p-2.5 space-y-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-full overflow-hidden bg-[var(--btn-primary-bg)] flex items-center justify-center text-xs font-bold text-[var(--btn-primary-text)] shrink-0">
                    {user.avatarUrl ? (
                      <img src={user.avatarUrl} alt={user.name || 'Avatar'} className="w-full h-full object-cover" />
                    ) : (
                      firstLetter
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {user.name || 'CortexCode User'}
                    </div>
                    <div
                      className="text-[11px] text-[var(--text-muted)] truncate"
                      title={user.email}
                    >
                      {user.email}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[var(--border-default)]">
                  <Link
                    href="/settings"
                    onClick={() => setMobileOpen(false)}
                    className="inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors"
                  >
                    <Settings className="w-3.5 h-3.5 shrink-0" />
                    <span>Settings</span>
                  </Link>
                  <Link
                    href="/logout"
                    onClick={() => setMobileOpen(false)}
                    className="inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-medium text-[var(--status-error)] hover:bg-[var(--status-error-bg)] transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5 shrink-0" />
                    <span>Sign out</span>
                  </Link>
                </div>
              </div>
            )
          ) : (
            <Link
              href="/login"
              onClick={() => setMobileOpen(false)}
              className="flex items-center justify-center gap-2 w-full px-3 py-2.5 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] text-[var(--btn-primary-text)] text-xs font-semibold transition-colors"
            >
              <LogIn className="w-4 h-4 shrink-0" />
              {!isCollapsed && <span>Sign In</span>}
            </Link>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[var(--bg-main)] text-[var(--text-primary)] flex">
      {/* Fixed/Sticky Left Sidebar on Desktop */}
      <aside
        className={`hidden lg:flex lg:flex-col sticky top-0 h-screen shrink-0 z-30 border-r border-[var(--sidebar-border)] bg-[var(--sidebar-bg)] transition-all duration-200 ${
          collapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        {renderSidebar(false)}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[var(--bg-overlay)] backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[85vw] bg-[var(--sidebar-bg)] border-r border-[var(--sidebar-border)] h-full shadow-2xl">
            {renderSidebar(true)}
          </aside>
        </div>
      )}

      {/* Main Column with Sticky Top Navbar */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 px-4 sm:px-6 border-b border-[var(--border-default)] flex items-center justify-between gap-3 bg-[var(--header-bg)] backdrop-blur-xl sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold text-[var(--text-primary)] truncate">{title}</h1>
              {subtitle && <p className="text-xs text-[var(--text-muted)] truncate hidden sm:block">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {actions}
            <NotificationBell />
            <ThemeSwitcher />
            <UserAvatarDropdown />
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
