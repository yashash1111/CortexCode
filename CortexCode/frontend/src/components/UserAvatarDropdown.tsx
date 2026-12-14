'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  User,
  Settings,
  ShieldCheck,
  LogOut,
  ChevronDown,
  Crown,
  Sun,
  Moon,
  Monitor,
} from 'lucide-react';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme, type ThemeMode } from '@/providers/ThemeProvider';

interface MenuItem {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  href?: string;
  action?: () => void;
  danger?: boolean;
}

export default function UserAvatarDropdown({
  variant = 'home',
}: {
  variant?: 'home' | 'workspace';
}) {
  const router = useRouter();
  const { user, logout, loading } = useAuth();
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = containerRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
        if (!items || items.length === 0) return;
        e.preventDefault();
        const activeIdx = Array.from(items).indexOf(document.activeElement as HTMLButtonElement);
        const nextIdx =
          e.key === 'ArrowDown'
            ? (activeIdx + 1) % items.length
            : (activeIdx - 1 + items.length) % items.length;
        items[nextIdx]?.focus();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (loading || !user) return null;

  const navigateTo = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  const handleSignOut = async () => {
    setOpen(false);
    await logout();
    router.replace('/login');
  };

  const isAdmin =
    user.role === 'SUPER_ADMIN' ||
    user.role === 'ADMIN' ||
    user.email?.toLowerCase() === 'yashashyashash1@gmail.com';

  const menuItems: MenuItem[] = [
    { label: 'Profile', icon: User, href: '/profile' },
    { label: 'CortexCode Pro & Billing', icon: Crown, href: '/billing' },
    ...(isAdmin ? [{ label: 'Super Admin Control', icon: ShieldCheck, href: '/admin' }] : []),
    { label: 'Settings', icon: Settings, href: '/settings' },
  ];

  const themeOptions: Array<{ id: ThemeMode; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'light', label: 'Light', icon: Sun },
    { id: 'dark', label: 'Dark', icon: Moon },
    { id: 'system', label: 'Auto', icon: Monitor },
  ];

  const initial = (user.name || user.email || 'U').charAt(0).toUpperCase();

  return (
    <div ref={containerRef} className="relative z-50">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Open user account menu"
        className={`flex items-center gap-2 rounded-full border transition-all duration-200 cursor-pointer ${
          variant === 'home'
            ? 'pl-1.5 pr-3 py-1 bg-[var(--bg-card)]/90 hover:bg-[var(--bg-hover)] border-[var(--border-default)] text-[var(--text-primary)] backdrop-blur-md shadow-md'
            : 'pl-1.5 pr-2.5 py-1 bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border-default)] text-[var(--text-primary)] shadow-sm'
        }`}
      >
        {user.avatarUrl ? (
          <img
            src={user.avatarUrl}
            alt={user.name}
            className="w-7 h-7 rounded-full object-cover border border-[#38BDF8]/40"
          />
        ) : (
          <div className="w-7 h-7 rounded-full bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-xs font-bold text-white shadow-sm">
            {initial}
          </div>
        )}
        <span className="hidden sm:inline text-xs font-semibold max-w-[120px] truncate">
          {user.name}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 opacity-75 transition-transform duration-300 ease-out ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      <div
        role="menu"
        aria-label="User Account Menu"
        aria-hidden={!open}
        className={`fixed sm:absolute right-4 sm:right-0 top-16 sm:top-auto sm:mt-2.5 w-[calc(100vw-2rem)] max-w-72 sm:w-72 rounded-2xl bg-[var(--bg-card)]/95 border border-[var(--border-default)] shadow-2xl backdrop-blur-xl text-[var(--text-primary)] z-50 origin-top-right transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          open
            ? 'opacity-100 scale-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 scale-95 -translate-y-2 pointer-events-none'
        }`}
      >
        {/* User Identity Header */}
        <div className="p-3.5 border-b border-[var(--border-default)] flex items-center gap-3">
          {user.avatarUrl ? (
            <img
              src={user.avatarUrl}
              alt={user.name}
              className="w-10 h-10 rounded-xl object-cover border border-[#38BDF8]/40 shrink-0"
            />
          ) : (
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-sm font-bold text-white shrink-0 shadow-sm">
              {initial}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-[var(--text-primary)] truncate">{user.name}</span>
              {user.entitlement?.isPro ? (
                <span className="px-1.5 py-0.5 rounded-full bg-gradient-to-r from-[#2563EB]/20 to-[#38BDF8]/20 border border-[#38BDF8]/50 text-[#2563EB] dark:text-[#38BDF8] text-[9px] font-bold shrink-0">
                  PRO
                </span>
              ) : (
                <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-[9px] font-semibold shrink-0">
                  {user.emailVerified !== false ? 'Free' : 'Unverified'}
                </span>
              )}
            </div>
            <p className="text-xs text-[var(--text-muted)] truncate">{user.email}</p>
          </div>
        </div>

        {/* Essential Navigation Links */}
        <div className="p-2 space-y-0.5">
          {menuItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                tabIndex={open ? 0 : -1}
                onClick={() => {
                  if (item.action) item.action();
                  else if (item.href) navigateTo(item.href);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-all duration-150 cursor-pointer text-left outline-none focus:bg-[var(--bg-hover)]"
              >
                <Icon className="w-4 h-4 shrink-0 text-[#2563EB] dark:text-[#38BDF8]" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Theme Selector */}
        <div className="px-3 py-2.5 border-t border-[var(--border-default)]">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
            Theme
          </div>
          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
            {themeOptions.map((opt) => {
              const Icon = opt.icon;
              const active = theme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitem"
                  tabIndex={open ? 0 : -1}
                  onClick={() => setTheme(opt.id)}
                  className={`flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all duration-150 cursor-pointer ${
                    active
                      ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-sm border border-[var(--border-default)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Sign Out */}
        <div className="p-2 border-t border-[var(--border-default)]">
          <button
            type="button"
            role="menuitem"
            tabIndex={open ? 0 : -1}
            onClick={handleSignOut}
            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-rose-500 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400 transition-all duration-150 cursor-pointer text-left outline-none focus:bg-rose-500/10"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    </div>
  );
}
