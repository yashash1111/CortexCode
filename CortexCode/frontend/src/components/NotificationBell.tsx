'use client';

import React, { useState, useRef, useEffect } from 'react';
import {
  Bell,
  Sparkles,
  CheckCheck,
  Trash2,
  Image as ImageIcon,
  MessageSquare,
  Zap,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useTheme } from '@/providers/ThemeProvider';

export type AppNotificationType = 'ai' | 'image' | 'system' | 'action';

export interface AppNotification {
  id: string;
  type: AppNotificationType;
  title: string;
  description: string;
  timestamp: string;
  read: boolean;
}

interface NotificationBellProps {
  notifications: AppNotification[];
  onMarkAllRead: () => void;
  onMarkRead: (id: string) => void;
  onClearAll: () => void;
  tokensUsed?: number;
}

export default function NotificationBell({
  notifications,
  onMarkAllRead,
  onMarkRead,
  onClearAll,
  tokensUsed = 0,
}: NotificationBellProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [ringing, setRinging] = useState(false);
  const { resolvedTheme } = useTheme();
  const isLight = resolvedTheme === 'light';
  const containerRef = useRef<HTMLDivElement>(null);
  const prevCountRef = useRef(notifications.length);

  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    if (notifications.length > prevCountRef.current) {
      setRinging(true);
      const timer = setTimeout(() => setRinging(false), 700);
      prevCountRef.current = notifications.length;
      return () => clearTimeout(timer);
    }
    prevCountRef.current = notifications.length;
  }, [notifications.length]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  const renderIcon = (type: AppNotificationType) => {
    switch (type) {
      case 'image':
        return (
          <div className="p-2 rounded-xl bg-cyan-500/15 border border-cyan-400/25 text-[#38BDF8] shrink-0">
            <ImageIcon size={14} />
          </div>
        );
      case 'ai':
        return (
          <div className="p-2 rounded-xl bg-[#2563EB]/20 border border-[#38BDF8]/25 text-[#38BDF8] shrink-0">
            <Sparkles size={14} />
          </div>
        );
      case 'system':
        return (
          <div className="p-2 rounded-xl bg-emerald-500/15 border border-emerald-400/25 text-emerald-400 shrink-0">
            <ShieldCheck size={14} />
          </div>
        );
      default:
        return (
          <div className="p-2 rounded-xl bg-slate-700/40 border border-white/10 text-slate-300 shrink-0">
            <Zap size={14} />
          </div>
        );
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`relative p-2 rounded-xl border transition-all duration-200 cursor-pointer ${
          isOpen
            ? 'bg-[#2563EB]/20 border-[#38BDF8]/50 text-[#F8FAFC] shadow-[0_0_16px_rgba(37,99,235,0.3)]'
            : 'bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
        title="Notifications"
        aria-label="Notifications"
        aria-expanded={isOpen}
      >
        <Bell
          size={15}
          className={`transition-transform duration-300 ${
            ringing ? 'rotate-12 scale-110 text-[#38BDF8]' : ''
          }`}
        />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 flex items-center justify-center min-w-[17px] h-[17px] px-1 rounded-full bg-[#2563EB] text-[10px] font-bold text-white shadow-[0_0_8px_rgba(37,99,235,0.65)] border border-[#0B1220]">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div
          role="dialog"
          aria-label="Notification Center"
          style={{
            backgroundColor: isLight ? '#FFFFFF' : '#0F172A',
            borderColor: isLight ? '#CBD5E1' : 'rgba(56, 189, 248, 0.25)',
            color: isLight ? '#0F172A' : '#F8FAFC',
          }}
          className="absolute right-0 mt-2.5 w-80 sm:w-96 rounded-2xl border shadow-2xl z-50 overflow-hidden animate-auth-card"
        >
          {/* Header */}
          <div
            style={{
              backgroundColor: isLight ? '#F8FAFC' : '#0B1220',
              borderColor: isLight ? '#E2E8F0' : 'rgba(255, 255, 255, 0.1)',
            }}
            className="px-4 py-3 border-b flex items-center justify-between"
          >
            <div className="flex items-center gap-2">
              <span className={`text-xs font-bold tracking-tight ${isLight ? 'text-slate-900' : 'text-[#F8FAFC]'}`}>
                Notifications
              </span>
              {unreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-[#2563EB]/15 border border-[#2563EB]/30 text-[10px] font-bold text-[#2563EB]">
                  {unreadCount} new
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={onMarkAllRead}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold text-[#2563EB] hover:bg-[#2563EB]/10 transition-colors cursor-pointer"
                  title="Mark all as read"
                >
                  <CheckCheck size={12} />
                  <span>Mark read</span>
                </button>
              )}
              {notifications.length > 0 && (
                <button
                  type="button"
                  onClick={onClearAll}
                  className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                    isLight ? 'text-slate-500 hover:text-rose-600 hover:bg-rose-50' : 'text-slate-400 hover:text-rose-400 hover:bg-rose-500/10'
                  }`}
                  title="Clear notifications"
                  aria-label="Clear notifications"
                >
                  <Trash2 size={12} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                  isLight ? 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/70' : 'text-slate-400 hover:text-white hover:bg-white/10'
                }`}
                aria-label="Close notifications"
              >
                <X size={12} />
              </button>
            </div>
          </div>

          {/* Notification List */}
          <div
            style={{ backgroundColor: isLight ? '#FFFFFF' : '#0F172A' }}
            className={`max-h-80 overflow-y-auto custom-scrollbar divide-y ${
              isLight ? 'divide-slate-100' : 'divide-white/5'
            }`}
          >
            {notifications.length === 0 ? (
              <div className="py-10 px-4 text-center">
                <div className={`w-10 h-10 rounded-2xl border flex items-center justify-center mx-auto mb-2.5 ${
                  isLight ? 'bg-slate-100 border-slate-200 text-slate-500' : 'bg-[#1E293B] border-white/10 text-slate-400'
                }`}>
                  <MessageSquare size={18} />
                </div>
                <p className={`text-xs font-semibold ${isLight ? 'text-slate-900' : 'text-[#F8FAFC]'}`}>
                  You&apos;re all caught up
                </p>
                <p className={`text-[11px] mt-0.5 ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                  Real-time AI, image, and workspace events appear here.
                </p>
              </div>
            ) : (
              notifications.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onMarkRead(item.id)}
                  className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors cursor-pointer ${
                    item.read
                      ? isLight ? 'bg-white hover:bg-slate-50' : 'bg-[#0F172A] hover:bg-white/[0.03]'
                      : isLight ? 'bg-blue-50/70 hover:bg-blue-50' : 'bg-[#172554]/40 hover:bg-[#172554]/60'
                  }`}
                >
                  {renderIcon(item.type)}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-xs font-semibold truncate ${isLight ? 'text-slate-900' : 'text-[#F8FAFC]'}`}>
                        {item.title}
                      </span>
                      <span className={`text-[10px] shrink-0 font-mono ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                        {item.timestamp}
                      </span>
                    </div>
                    <p className={`text-[11px] leading-relaxed mt-0.5 line-clamp-2 ${isLight ? 'text-slate-600' : 'text-slate-300'}`}>
                      {item.description}
                    </p>
                  </div>
                  {!item.read && (
                    <span className="w-2 h-2 rounded-full bg-[#2563EB] shrink-0 mt-1.5" />
                  )}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
