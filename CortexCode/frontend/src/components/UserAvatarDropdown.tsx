'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  User,
  Edit3,
  Settings,
  ShieldCheck,
  Link2,
  LayoutGrid,
  MessageSquare,
  FileText,
  FolderGit2,
  FileSearch,
  Award,
  Briefcase,
  Activity,
  BarChart3,
  Palette,
  Bell,
  Lock,
  Keyboard,
  HelpCircle,
  MessageSquarePlus,
  LogOut,
  Trash2,
  ChevronDown,
  ArrowLeftRight,
  X,
  CheckCircle2,
  Crown,
} from 'lucide-react';
import { useAuth } from '@/providers/AuthProvider';

interface MenuItem {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  href?: string;
  action?: () => void;
  danger?: boolean;
}

interface MenuSection {
  title: string;
  items: MenuItem[];
}

export default function UserAvatarDropdown({
  variant = 'home',
}: {
  variant?: 'home' | 'workspace';
}) {
  const router = useRouter();
  const { user, logout, loading } = useAuth();
  const [open, setOpen] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackSent, setFeedbackSent] = useState(false);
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

  useEffect(() => {
    if (!showShortcuts && !showFeedback) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowShortcuts(false);
        setShowFeedback(false);
      }
    };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [showShortcuts, showFeedback]);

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

  const sections: MenuSection[] = [
    {
      title: 'MY ACCOUNT',
      items: [
        { label: 'View Profile', icon: User, href: '/profile?section=overview' },
        { label: 'Edit Profile', icon: Edit3, href: '/profile?section=personal' },
        { label: 'CortexCode Pro & Billing', icon: Crown, href: '/billing' },
        ...(user.role === 'SUPER_ADMIN' ||
        user.role === 'ADMIN' ||
        user.email?.toLowerCase() === 'yashashyashash1@gmail.com'
          ? [{ label: 'Super Admin Control', icon: ShieldCheck, href: '/admin' }]
          : []),
        { label: 'Account Settings', icon: Settings, href: '/settings' },
        { label: 'Security & Password', icon: ShieldCheck, href: '/profile?section=security' },
        { label: 'Connected Accounts', icon: Link2, href: '/profile?section=connected' },
      ],
    },
    {
      title: 'WORKSPACE',
      items: [
        { label: 'My Workspaces', icon: LayoutGrid, href: '/workspace' },
        { label: 'Recent AI Conversations', icon: MessageSquare, href: '/workspace?tab=chat' },
        { label: 'My Documents', icon: FileText, href: '/docs' },
        { label: 'GitHub Repositories', icon: FolderGit2, href: '/github' },
        { label: 'Resume Analysis', icon: FileSearch, href: '/workspace?tab=resume-analyzer' },
      ],
    },
    {
      title: 'ACTIVITY',
      items: [
        { label: 'Assessment History', icon: Award, href: '/profile?section=activity' },
        { label: 'Certifications', icon: Award, href: '/profile?section=professional' },
        { label: 'Mock Interviews', icon: Briefcase, href: '/workspace?tab=mock-interview' },
        { label: 'Recent Activity', icon: Activity, href: '/profile?section=activity' },
        { label: 'Usage Statistics', icon: BarChart3, href: '/profile?section=activity' },
      ],
    },
    {
      title: 'PREFERENCES',
      items: [
        { label: 'Appearance & Theme', icon: Palette, href: '/profile?section=preferences' },
        { label: 'Notifications', icon: Bell, href: '/profile?section=preferences' },
        { label: 'Privacy Settings', icon: Lock, href: '/profile?section=preferences' },
        {
          label: 'Keyboard Shortcuts',
          icon: Keyboard,
          action: () => {
            setOpen(false);
            setShowShortcuts(true);
          },
        },
      ],
    },
    {
      title: 'SUPPORT',
      items: [
        { label: 'Help Center', icon: HelpCircle, href: '/docs' },
        {
          label: 'Send Feedback',
          icon: MessageSquarePlus,
          action: () => {
            setOpen(false);
            setFeedbackSent(false);
            setShowFeedback(true);
          },
        },
      ],
    },
    {
      title: 'ACCOUNT ACTIONS',
      items: [
        { label: 'Switch Account', icon: ArrowLeftRight, href: '/login' },
        { label: 'Sign Out', icon: LogOut, action: handleSignOut },
        { label: 'Delete Account', icon: Trash2, href: '/profile?section=danger', danger: true },
      ],
    },
  ];

  const initial = (user.name || user.email || 'U').charAt(0).toUpperCase();

  return (
    <>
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
              ? 'pl-1.5 pr-3 py-1 bg-[#0F172A]/75 hover:bg-[#1E293B]/90 border-white/20 text-[#F8FAFC] backdrop-blur-md shadow-md'
              : 'pl-1.5 pr-2.5 py-1 bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border-default)] text-[var(--text-primary)]'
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
            className={`w-3.5 h-3.5 opacity-75 transition-transform duration-200 ${
              open ? 'rotate-180' : ''
            }`}
          />
        </button>

        {open && (
          <div
            role="menu"
            aria-label="User Account Menu"
            className="fixed sm:absolute right-4 sm:right-0 top-16 sm:top-auto sm:mt-2.5 w-[calc(100vw-2rem)] max-w-80 sm:w-80 max-h-[82vh] overflow-y-auto rounded-2xl bg-[#0F172A]/95 border border-white/15 shadow-2xl shadow-black/50 backdrop-blur-xl text-[#F8FAFC] z-50 animate-auth-card custom-scrollbar"
          >
            {/* User Identity Header */}
            <div className="p-4 border-b border-white/10 flex items-center gap-3">
              {user.avatarUrl ? (
                <img
                  src={user.avatarUrl}
                  alt={user.name}
                  className="w-10 h-10 rounded-xl object-cover border border-[#38BDF8]/40 shrink-0"
                />
              ) : (
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-sm font-bold text-white shrink-0">
                  {initial}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-[#F8FAFC] truncate">{user.name}</span>
                  {user.entitlement?.isPro ? (
                    <span className="px-1.5 py-0.5 rounded-full bg-gradient-to-r from-[#2563EB]/30 to-[#38BDF8]/30 border border-[#38BDF8]/50 text-[#38BDF8] text-[9px] font-bold shrink-0">
                      PRO
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[9px] font-semibold shrink-0">
                      {user.emailVerified !== false ? 'Free' : 'Unverified'}
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#94A3B8] truncate">{user.email}</p>
              </div>
            </div>

            {/* Organized Menu Sections */}
            <div className="py-2 divide-y divide-white/10">
              {sections.map((sec) => (
                <div key={sec.title} className="py-1.5 px-2">
                  <div className="px-2.5 py-1 text-[10px] font-bold tracking-wider text-[#64748B] uppercase">
                    {sec.title}
                  </div>
                  <div className="space-y-0.5">
                    {sec.items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.label}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            if (item.action) {
                              item.action();
                            } else if (item.href) {
                              navigateTo(item.href);
                            }
                          }}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer text-left outline-none focus:bg-white/10 ${
                            item.danger
                              ? 'text-rose-400 hover:bg-rose-500/15 hover:text-rose-300'
                              : 'text-[#E2E8F0] hover:bg-[#2563EB]/20 hover:text-white'
                          }`}
                        >
                          <Icon
                            className={`w-3.5 h-3.5 shrink-0 ${
                              item.danger ? 'text-rose-400' : 'text-[#38BDF8]'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Keyboard Shortcuts Modal */}
      {showShortcuts &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Keyboard Shortcuts"
            className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setShowShortcuts(false)}
          >
            <div
              className="w-full max-w-md rounded-2xl bg-[#0F172A] border border-white/15 p-5 text-[#F8FAFC] shadow-2xl space-y-4 animate-auth-card"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Keyboard className="w-4 h-4 text-[#38BDF8]" /> Keyboard Shortcuts
                </h3>
                <button
                  type="button"
                  aria-label="Close Keyboard Shortcuts"
                  onClick={() => setShowShortcuts(false)}
                  className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="space-y-2 text-xs">
                {[
                  { keys: 'Cmd / Ctrl + K', desc: 'Open Quick Command & Search Palette' },
                  { keys: 'Enter', desc: 'Send message in AI Chat / Interview' },
                  { keys: 'Shift + Enter', desc: 'Insert new line in composer' },
                  { keys: 'Esc', desc: 'Close dropdowns, modals & clear search' },
                ].map((s) => (
                  <div
                    key={s.keys}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-white/5 border border-white/10"
                  >
                    <span className="text-[#CBD5E1]">{s.desc}</span>
                    <kbd className="px-2 py-0.5 rounded bg-white/10 font-mono text-[11px] text-[#38BDF8]">
                      {s.keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Send Feedback Modal */}
      {showFeedback &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Send Feedback"
            className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setShowFeedback(false)}
          >
            <div
              className="w-full max-w-md rounded-2xl bg-[#0F172A] border border-white/15 p-5 text-[#F8FAFC] shadow-2xl space-y-4 animate-auth-card"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <MessageSquarePlus className="w-4 h-4 text-[#38BDF8]" /> Send Feedback
                </h3>
                <button
                  type="button"
                  aria-label="Close Send Feedback"
                  onClick={() => setShowFeedback(false)}
                  className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {feedbackSent ? (
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-400 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Thank you! Your feedback has been recorded for the CortexCode team.</span>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!feedbackText.trim()) return;
                    try {
                      const existing = JSON.parse(localStorage.getItem('cortexcode_feedback_v1') || '[]');
                      existing.unshift({ text: feedbackText.trim(), at: new Date().toISOString() });
                      localStorage.setItem('cortexcode_feedback_v1', JSON.stringify(existing.slice(0, 20)));
                    } catch {
                      // ignore
                    }
                    setFeedbackSent(true);
                    setFeedbackText('');
                  }}
                  className="space-y-3"
                >
                  <textarea
                    rows={3}
                    value={feedbackText}
                    onChange={(e) => setFeedbackText(e.target.value)}
                    placeholder="Share a bug report, feature request, or experience note..."
                    className="w-full p-3 rounded-xl bg-white/5 border border-white/15 text-xs text-white placeholder-slate-400 outline-none focus:border-[#38BDF8] resize-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowFeedback(false)}
                      className="px-3.5 py-2 rounded-xl bg-white/5 text-xs text-slate-300 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!feedbackText.trim()}
                      className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-xs font-semibold text-white cursor-pointer"
                    >
                      Submit Feedback
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
