'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { apiClient } from '@/lib/apiClient';
import {
  LayoutDashboard,
  Users,
  Activity,
  CreditCard,
  Server,
  UserCog,
  FileCheck2,
  Settings,
  RefreshCw,
  ArrowLeft,
  Menu,
  X,
  ShieldCheck,
  Calendar,
  PanelLeftClose,
  PanelLeftOpen,
  Clock,
  Lock,
  LifeBuoy,
  ThumbsUp,
} from 'lucide-react';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import UserAvatarDropdown from '@/components/UserAvatarDropdown';
import NotificationBell from '@/components/NotificationBell';
import { AdminLockScreen } from './AdminLockScreen';
import { usePreventHorizontalSwipeNavigation } from './trackpadGuard';
import type { AdminMe, AdminTab, DateRangeKey } from './types';

interface NavItem {
  id: AdminTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'Core' | 'Operations' | 'Governance';
  superOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, group: 'Core' },
  { id: 'users', label: 'Users', icon: Users, group: 'Core' },
  { id: 'sessions', label: 'Active Sessions', icon: Activity, group: 'Core' },
  { id: 'billing', label: 'Subscriptions & Billing', icon: CreditCard, group: 'Operations' },
  { id: 'monitoring', label: 'AI & System Health', icon: Server, group: 'Operations' },
  { id: 'feedback', label: 'Chat Feedback', icon: ThumbsUp, group: 'Operations' },
  { id: 'support', label: 'Help & Support', icon: LifeBuoy, group: 'Operations' },
  { id: 'admins', label: 'Admin Management', icon: UserCog, group: 'Governance', superOnly: true },
  { id: 'audit', label: 'Audit Logs', icon: FileCheck2, group: 'Governance' },
  { id: 'settings', label: 'Security & Policies', icon: Settings, group: 'Governance' },
];

const DATE_RANGES: Array<{ id: DateRangeKey; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: '7d', label: 'Last 7D' },
  { id: '30d', label: 'Last 30D' },
  { id: 'all', label: 'All Time' },
  { id: 'custom', label: 'Custom' },
];

interface AdminShellProps {
  adminMe: AdminMe;
  activeTab: AdminTab;
  onTabChange: (tab: AdminTab) => void;
  pageTitle?: string;
  showDateFilter?: boolean;
  dateRange: DateRangeKey;
  onDateRangeChange: (r: DateRangeKey) => void;
  customFrom: string;
  customTo: string;
  onCustomFromChange: (v: string) => void;
  onCustomToChange: (v: string) => void;
  refreshing: boolean;
  onRefresh: () => void;
  lastUpdated: Date | null;
  realtimeState?: 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'error';
  realtimeError?: string | null;
  onReconnectRealtime?: () => void;
  supportBadgeCount?: number;
  children: React.ReactNode;
}

const ADMIN_IDLE_MINUTES_KEY = 'cortexcode_admin_idle_minutes';
const ADMIN_LAST_ACTIVITY_KEY = 'cortexcode_admin_last_activity';

export function AdminShell({
  adminMe,
  activeTab,
  onTabChange,
  pageTitle,
  showDateFilter = true,
  dateRange,
  onDateRangeChange,
  customFrom,
  customTo,
  onCustomFromChange,
  onCustomToChange,
  refreshing,
  onRefresh,
  lastUpdated,
  realtimeState = 'disconnected',
  realtimeError,
  onReconnectRealtime,
  supportBadgeCount = 0,
  children,
}: AdminShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [isLocked, setIsLocked] = useState<boolean>(Boolean(adminMe.isLocked));
  const [lockedAt, setLockedAt] = useState<string | null>(adminMe.lockedAt || null);
  const [locking, setLocking] = useState(false);
  const [idleMinutes, setIdleMinutes] = useState<number>(60);
  const lastActivityRef = useRef<number>(0);
  const lockingRef = useRef(false);
  const shellRef = useRef<HTMLDivElement>(null);

  usePreventHorizontalSwipeNavigation(shellRef);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileNavOpen]);

  useEffect(() => {
    queueMicrotask(() => {
      setIsLocked(Boolean(adminMe.isLocked));
      setLockedAt(adminMe.lockedAt || null);
    });
  }, [adminMe.isLocked, adminMe.lockedAt]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const savedMin = Number(localStorage.getItem(ADMIN_IDLE_MINUTES_KEY) || 60);
    if ([15, 30, 60, 120].includes(savedMin)) {
      queueMicrotask(() => {
        setIdleMinutes(savedMin);
      });
    }
  }, []);

  const triggerLockSession = async () => {
    if (lockingRef.current || isLocked) return;
    lockingRef.current = true;
    setLocking(true);
    try {
      const res = await apiClient.post('/api/admin/control/session/lock', {}, { timeout: 15000 });
      setLockedAt(res.data?.data?.lockedAt || new Date().toISOString());
    } catch {
      setLockedAt(new Date().toISOString());
    } finally {
      setIsLocked(true);
      setLocking(false);
      lockingRef.current = false;
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined' || isLocked) return;

    const timeoutMs = idleMinutes * 60 * 1000;
    const now = Date.now();
    const stored = Number(localStorage.getItem(ADMIN_LAST_ACTIVITY_KEY) || 0);
    if (stored > 0 && now - stored >= timeoutMs) {
      queueMicrotask(() => {
        void triggerLockSession();
      });
      return;
    }

    lastActivityRef.current = now;
    localStorage.setItem(ADMIN_LAST_ACTIVITY_KEY, String(now));

    let lastWrite = now;
    const recordActivity = () => {
      if (lockingRef.current) return;
      const t = Date.now();
      lastActivityRef.current = t;
      if (t - lastWrite > 5000) {
        lastWrite = t;
        localStorage.setItem(ADMIN_LAST_ACTIVITY_KEY, String(t));
      }
    };

    const checkIdle = () => {
      if (lockingRef.current) return;
      const latest = Math.max(
        lastActivityRef.current,
        Number(localStorage.getItem(ADMIN_LAST_ACTIVITY_KEY) || 0)
      );
      if (Date.now() - latest >= timeoutMs) {
        void triggerLockSession();
      }
    };

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
      'click',
    ];
    events.forEach((ev) => window.addEventListener(ev, recordActivity, { passive: true }));
    const onVisibility = () => {
      if (document.visibilityState === 'visible') checkIdle();
    };
    document.addEventListener('visibilitychange', onVisibility);
    const interval = setInterval(checkIdle, 15_000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, recordActivity));
      document.removeEventListener('visibilitychange', onVisibility);
      clearInterval(interval);
    };
  }, [idleMinutes, isLocked]);

  const visibleItems = NAV_ITEMS.filter((item) => !item.superOnly || adminMe.isMainSuperAdmin);
  const groups: Array<'Core' | 'Operations' | 'Governance'> = ['Core', 'Operations', 'Governance'];
  const currentTitle = pageTitle || NAV_ITEMS.find((i) => i.id === activeTab)?.label || 'Overview';

  const renderSidebar = (isMobile: boolean) => {
    const isCollapsed = !isMobile && collapsed;
    return (
      <div className="flex flex-col h-full bg-[var(--bg-card)] border-r border-[var(--border-default)]">
        <div className="h-16 px-3.5 flex items-center justify-between border-b border-[var(--border-default)]">
          <Link href="/admin" className={`flex items-center gap-2.5 min-w-0 ${isCollapsed ? 'mx-auto' : ''}`}>
            <div className="w-8 h-8 rounded-lg overflow-hidden border border-[var(--border-default)] bg-[var(--bg-secondary)] shrink-0">
              <Image src="/logo.jpg" alt="CortexCode" width={32} height={32} className="w-full h-full object-cover" />
            </div>
            {!isCollapsed && (
              <div className="min-w-0">
                <div className="text-sm font-bold text-[var(--text-primary)] truncate">CortexCode</div>
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[#2563EB] flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 shrink-0" />
                  {adminMe.isMainSuperAdmin ? 'Super Admin' : 'Admin'}
                </div>
              </div>
            )}
          </Link>

          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            !isCollapsed && (
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition-colors cursor-pointer"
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
              className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition-colors cursor-pointer"
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5">
          {groups.map((group) => {
            const items = visibleItems.filter((i) => i.group === group);
            if (items.length === 0) return null;
            return (
              <div key={group} className="space-y-1">
                {!isCollapsed && (
                  <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    {group}
                  </div>
                )}
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  const badgeCount = item.id === 'support' ? supportBadgeCount : 0;
                  const badgeText = badgeCount > 99 ? '99+' : String(badgeCount);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={
                        isCollapsed
                          ? badgeCount > 0
                            ? `${item.label} (${badgeText} unread)`
                            : item.label
                          : undefined
                      }
                      onClick={() => {
                        onTabChange(item.id);
                        setMobileNavOpen(false);
                      }}
                      className={`relative w-full flex items-center ${
                        isCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
                      } py-2.5 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                        active
                          ? 'bg-[#2563EB] text-white shadow-sm'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {!isCollapsed && (
                        <>
                          <span className="truncate flex-1 text-left">{item.label}</span>
                          {badgeCount > 0 && (
                            <span
                              data-testid="admin-support-badge"
                              className={`ml-auto inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full text-[10px] font-bold tabular-nums ${
                                active
                                  ? 'bg-white text-[#2563EB]'
                                  : 'bg-rose-500 text-white'
                              }`}
                            >
                              {badgeText}
                            </span>
                          )}
                        </>
                      )}
                      {isCollapsed && badgeCount > 0 && (
                        <span
                          data-testid="admin-support-badge"
                          className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center tabular-nums"
                        >
                          {badgeText}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="p-2.5 border-t border-[var(--border-default)] space-y-2">
          {!isCollapsed && (
            <div className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
              <div className="text-[10px] font-semibold text-[var(--text-muted)] uppercase">Signed in as</div>
              <div className="text-xs font-medium text-[var(--text-primary)] truncate">{adminMe.email}</div>
            </div>
          )}
          <Link
            href="/workspace"
            title={isCollapsed ? 'Back to Workspace' : undefined}
            className={`w-full flex items-center justify-center gap-1.5 ${
              isCollapsed ? 'px-2' : 'px-3'
            } py-2 rounded-xl border border-[var(--border-default)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition-colors`}
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
            {!isCollapsed && <span>Back to Workspace</span>}
          </Link>
        </div>
      </div>
    );
  };

  return (
    <div ref={shellRef} className="admin-shell-root min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] flex">
      {/* Desktop Collapsible Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-all duration-200 ${
          collapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        {renderSidebar(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/50 backdrop-blur-xs" onClick={() => setMobileNavOpen(false)} />
          <div className="relative z-10 w-64 max-w-[82vw] h-full">{renderSidebar(true)}</div>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-6 bg-[var(--bg-card)]/90 backdrop-blur-md border-b border-[var(--border-default)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-[var(--border-default)] text-[var(--text-secondary)] cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-[var(--text-primary)] truncate">{currentTitle}</h1>
              {lastUpdated && (
                <p className="text-[11px] text-[var(--text-muted)] hidden sm:flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  Last updated {lastUpdated.toLocaleTimeString()}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={idleMinutes}
              onChange={(e) => {
                const val = Number(e.target.value);
                setIdleMinutes(val);
                localStorage.setItem(ADMIN_IDLE_MINUTES_KEY, String(val));
              }}
              title="Auto-lock inactivity timeout"
              aria-label="Auto-lock inactivity timeout"
              className="hidden xl:block px-2.5 py-1.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[11px] font-medium text-[var(--text-secondary)]"
            >
              <option value={15}>Auto-lock: 15m</option>
              <option value={30}>Auto-lock: 30m</option>
              <option value={60}>Auto-lock: 1h</option>
              <option value={120}>Auto-lock: 2h</option>
            </select>

            <button
              type="button"
              onClick={() => void triggerLockSession()}
              disabled={locking || isLocked}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-500 text-xs font-semibold hover:bg-amber-500/20 transition-colors cursor-pointer disabled:opacity-60"
              title="Lock Admin Session"
            >
              <Lock className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{locking ? 'Locking...' : 'Lock Session'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if ((realtimeState === 'error' || realtimeState === 'disconnected') && onReconnectRealtime) {
                  onReconnectRealtime();
                }
              }}
              title={
                realtimeState === 'connected'
                  ? 'Realtime Socket.IO connected to admin channel'
                  : realtimeError || `Realtime status: ${realtimeState}`
              }
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold transition-colors ${
                realtimeState === 'connected'
                  ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-600 dark:text-emerald-400 cursor-default'
                  : realtimeState === 'connecting' || realtimeState === 'reconnecting'
                    ? 'bg-amber-500/10 border-amber-500/25 text-amber-600 dark:text-amber-400 cursor-default'
                    : 'bg-rose-500/10 border-rose-500/25 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  realtimeState === 'connected'
                    ? 'bg-emerald-500'
                    : realtimeState === 'connecting' || realtimeState === 'reconnecting'
                      ? 'bg-amber-500'
                      : 'bg-rose-500'
                }`}
              />
              <span>
                {realtimeState === 'connected'
                  ? 'Connected'
                  : realtimeState === 'reconnecting'
                    ? 'Reconnecting'
                    : realtimeState === 'connecting'
                      ? 'Connecting'
                      : realtimeState === 'error'
                        ? 'Offline (Retry)'
                        : 'Disconnected'}
              </span>
            </button>

            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs font-medium text-[var(--text-primary)] hover:border-[#2563EB]/40 transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-[#2563EB]' : ''}`} />
              <span className="hidden md:inline">{refreshing ? 'Refreshing...' : 'Refresh'}</span>
            </button>

            <NotificationBell />
            <ThemeSwitcher />
            <UserAvatarDropdown />
          </div>
        </header>

        {/* Global Date Range Bar for Overview, Billing & Monitoring */}
        {showDateFilter && (activeTab === 'overview' || activeTab === 'billing' || activeTab === 'monitoring') && (
          <div className="px-4 sm:px-6 py-2.5 bg-[var(--bg-secondary)]/40 border-b border-[var(--border-default)] flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              <Calendar className="w-3.5 h-3.5 text-[var(--text-muted)] mr-1" />
              {DATE_RANGES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onDateRangeChange(r.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                    dateRange === r.id
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[var(--bg-card)] border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            {dateRange === 'custom' && (
              <div className="flex items-center gap-2 text-xs flex-wrap">
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => onCustomFromChange(e.target.value)}
                  className="px-2 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
                />
                <span className="text-[var(--text-muted)]">to</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => onCustomToChange(e.target.value)}
                  className="px-2 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
                />
                {customFrom && customTo && customFrom > customTo && (
                  <span className="text-[11px] font-semibold text-rose-500">
                    Start date must be on or before end date
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>

      {isLocked && (
        <AdminLockScreen
          adminEmail={adminMe.email}
          lockedAt={lockedAt}
          onUnlocked={() => {
            const now = Date.now();
            lastActivityRef.current = now;
            localStorage.setItem(ADMIN_LAST_ACTIVITY_KEY, String(now));
            setIsLocked(false);
            setLockedAt(null);
            onRefresh();
          }}
        />
      )}
    </div>
  );
}
