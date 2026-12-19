'use client';

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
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
import SubscriptionBadge from '@/components/SubscriptionBadge';
import { UserAvatar } from '@/components/UserAvatar';
import SignOutModal from '@/components/SignOutModal';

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
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  );
  const [showSignOutModal, setShowSignOutModal] = useState(false);
  const [menuPos, setMenuPos] = useState<{ top: number; right: number }>({ top: 64, right: 16 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    setMenuPos({
      top: Math.round(rect.bottom + 10),
      right: Math.max(16, Math.round(window.innerWidth - rect.right)),
    });
  }, []);

  useEffect(() => {
    if (!open) return;

    updateMenuPosition();

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        menuRef.current &&
        !menuRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const items = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]');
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

    window.addEventListener('resize', updateMenuPosition);
    window.addEventListener('scroll', updateMenuPosition, true);
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('resize', updateMenuPosition);
      window.removeEventListener('scroll', updateMenuPosition, true);
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, updateMenuPosition]);

  if (loading || !user) return null;

  const navigateTo = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  const handleSignOutClick = () => {
    setOpen(false);
    setShowSignOutModal(true);
  };

  const confirmSignOut = async () => {
    await logout();
  };

  const normalizedEmail = user.email?.trim().toLowerCase() ?? '';
  const isMainSuperAdmin =
    user.role === 'SUPER_ADMIN' && normalizedEmail === 'yashashyashash1@gmail.com';
  const isSecondaryAdmin = !isMainSuperAdmin && user.role === 'ADMIN';

  const menuItems: MenuItem[] = [
    { label: 'Profile', icon: User, href: '/profile' },
    { label: 'CortexCode Pro & Billing', icon: Crown, href: '/billing' },
    ...(isMainSuperAdmin
      ? [{ label: 'Super Admin Control', icon: ShieldCheck, href: '/admin' }]
      : isSecondaryAdmin
      ? [{ label: 'Admin Console', icon: ShieldCheck, href: '/admin' }]
      : []),
    { label: 'Settings', icon: Settings, href: '/settings' },
  ];

  const themeOptions: Array<{ id: ThemeMode; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'light', label: 'Light', icon: Sun },
    { id: 'dark', label: 'Dark', icon: Moon },
    { id: 'system', label: 'Auto', icon: Monitor },
  ];

  const menuContent = (
    <div
      ref={menuRef}
      role="menu"
      aria-label="User Account Menu"
      aria-hidden={!open}
      style={{
        top: `${menuPos.top}px`,
        right: `${menuPos.right}px`,
      }}
      className={`fixed w-[calc(100vw-2rem)] max-w-72 sm:w-72 rounded-2xl bg-[var(--bg-card)]/95 border border-[var(--border-default)] shadow-2xl backdrop-blur-xl text-[var(--text-primary)] z-[9999] origin-top-right transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
        open
          ? 'opacity-100 scale-100 translate-y-0 pointer-events-auto'
          : 'opacity-0 scale-95 -translate-y-2 pointer-events-none'
      }`}
    >
      {/* User Identity Header */}
      <div className="p-3.5 border-b border-[var(--border-default)] flex items-center gap-3">
        <UserAvatar
          avatarUrl={user.avatarUrl}
          name={user.name}
          email={user.email}
          className="w-10 h-10 rounded-xl border border-[var(--border-default)]"
          textClassName="text-sm"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-[var(--text-primary)] truncate">{user.name}</span>
            <SubscriptionBadge
              isPro={user.entitlement?.isPro}
              planCode={user.entitlement?.planCode}
              size="xs"
            />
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
          onClick={handleSignOutClick}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-rose-500 hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400 transition-all duration-150 cursor-pointer text-left outline-none focus:bg-rose-500/10"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="relative z-50">
      <button
        ref={triggerRef}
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
        <UserAvatar
          avatarUrl={user.avatarUrl}
          name={user.name}
          email={user.email}
          className="w-7 h-7 rounded-full border border-[var(--border-default)]"
          textClassName="text-xs"
        />
        <span className="hidden sm:inline text-xs font-semibold max-w-[120px] truncate">
          {user.name}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 opacity-75 transition-transform duration-300 ease-out ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {mounted ? createPortal(menuContent, document.body) : null}
      <SignOutModal
        open={showSignOutModal}
        onCancel={() => setShowSignOutModal(false)}
        onConfirm={confirmSignOut}
      />
    </div>
  );
}
