'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  Bell,
  Sparkles,
  CheckCheck,
  Trash2,
  Image as ImageIcon,
  Zap,
  ShieldCheck,
  X,
  CreditCard,
  SlidersHorizontal,
  Mail,
  Smartphone,
  ChevronRight,
  Loader2,
} from 'lucide-react';
import { apiClient } from '@/lib/apiClient';
import { requestFcmPushToken, subscribeForegroundPush } from '@/lib/firebase';
import { getRealtimeSocket, isDuplicateRealtimeEvent, type RealtimeAdminEvent } from '@/lib/socketClient';

export type AppNotificationType = 'ai' | 'image' | 'system' | 'action' | 'security' | 'billing';

export interface AppNotification {
  id: string;
  type: AppNotificationType;
  category?: string;
  title: string;
  description: string;
  timestamp: string;
  read: boolean;
  link?: string | null;
  emailStatus?: string | null;
  pushStatus?: string | null;
}

interface NotificationPreferences {
  emailNotifications: boolean;
  pushNotifications: boolean;
  inAppNotifications: boolean;
  securityAlerts: boolean;
  billingAlerts: boolean;
  aiTaskAlerts: boolean;
}

interface NotificationBellProps {
  notifications?: AppNotification[];
  onMarkAllRead?: () => void;
  onMarkRead?: (id: string) => void;
  onClearAll?: () => void;
  tokensUsed?: number;
}

export default function NotificationBell({
  notifications: propNotifications,
  onMarkAllRead,
  onMarkRead,
  onClearAll,
}: NotificationBellProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [view, setView] = useState<'inbox' | 'preferences'>('inbox');
  const [ringing, setRinging] = useState(false);

  const [apiNotifications, setApiNotifications] = useState<AppNotification[]>([]);
  const [unreadCountApi, setUnreadCountApi] = useState(0);
  const [totalApi, setTotalApi] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);

  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [pushStatusMsg, setPushStatusMsg] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  const fetchNotifications = useCallback(async (targetPage = 1, append = false) => {
    setLoading(true);
    try {
      const res = await apiClient.get('/api/notifications', {
        params: { page: targetPage, limit: 15 },
      });
      if (res.data?.success && res.data?.data) {
        const rows = (res.data.data.notifications || []).map(
          (n: {
            id: string;
            type?: string;
            category?: string;
            title: string;
            content: string;
            createdAt: string;
            read?: boolean;
            link?: string;
            emailStatus?: string;
            pushStatus?: string;
          }) => ({
          id: n.id,
          type: (n.type || 'system') as AppNotificationType,
          category: n.category,
          title: n.title,
          description: n.content,
          timestamp: n.createdAt,
          read: Boolean(n.read),
          link: n.link,
          emailStatus: n.emailStatus,
          pushStatus: n.pushStatus,
        }));
        setApiNotifications((prev) => (append ? [...prev, ...rows] : rows));
        setUnreadCountApi(Number(res.data.data.unreadCount || 0));
        setTotalApi(Number(res.data.data.total || rows.length));
        setPage(targetPage);
      }
    } catch {
      // Fail quietly when unauthenticated
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchPreferences = useCallback(async () => {
    try {
      const res = await apiClient.get('/api/notifications/preferences');
      if (res.data?.success && res.data?.data) {
        setPrefs(res.data.data);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let ringTimer: number | null = null;
    queueMicrotask(() => {
      if (!disposed) void fetchNotifications(1, false);
    });
    const interval = setInterval(() => {
      if (!disposed && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
        void fetchNotifications(1, false);
      }
    }, 30_000);

    let unsubscribePush = () => {};
    void subscribeForegroundPush(() => {
      if (disposed) return;
      setRinging(true);
      if (ringTimer !== null) window.clearTimeout(ringTimer);
      ringTimer = window.setTimeout(() => {
        if (!disposed) setRinging(false);
      }, 700);
      queueMicrotask(() => {
        if (!disposed) void fetchNotifications(1, false);
      });
    }).then((unsub) => {
      if (disposed) {
        unsub();
      } else {
        unsubscribePush = unsub;
      }
    });

    const socket = getRealtimeSocket();
    const onRealtimeEvent = (evt: RealtimeAdminEvent) => {
      if (disposed || !evt || isDuplicateRealtimeEvent(`bell_${evt.eventId}`)) return;
      if (evt.type === 'notification' || evt.type === 'support_ticket') {
        setRinging(true);
        if (ringTimer !== null) window.clearTimeout(ringTimer);
        ringTimer = window.setTimeout(() => {
          if (!disposed) setRinging(false);
        }, 700);
        void fetchNotifications(1, false);
      }
    };
    socket?.on('realtime:event', onRealtimeEvent);

    return () => {
      disposed = true;
      clearInterval(interval);
      if (ringTimer !== null) window.clearTimeout(ringTimer);
      socket?.off('realtime:event', onRealtimeEvent);
      unsubscribePush();
    };
  }, [fetchNotifications]);

  useEffect(() => {
    if (isOpen && view === 'preferences' && !prefs) {
      queueMicrotask(() => {
        void fetchPreferences();
      });
    }
  }, [isOpen, view, prefs, fetchPreferences]);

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

  // Merge backend notifications with any local workspace notifications passed as props
  const mergedNotifications = React.useMemo(() => {
    if (!propNotifications || propNotifications.length === 0) return apiNotifications;
    const seen = new Set(apiNotifications.map((n) => n.id));
    const extras = propNotifications.filter((n) => !seen.has(n.id));
    return [...apiNotifications, ...extras];
  }, [apiNotifications, propNotifications]);

  const unreadCount = Math.max(
    unreadCountApi,
    mergedNotifications.filter((n) => !n.read).length
  );

  const handleMarkRead = async (id: string) => {
    setApiNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    setUnreadCountApi((c) => Math.max(0, c - 1));
    onMarkRead?.(id);
    await apiClient.patch(`/api/notifications/${id}/read`).catch(() => {});
  };

  const handleMarkAllRead = async () => {
    setApiNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setUnreadCountApi(0);
    onMarkAllRead?.();
    await apiClient.patch('/api/notifications/read-all').catch(() => {});
  };

  const handleDelete = async (id: string) => {
    const target = apiNotifications.find((n) => n.id === id);
    setApiNotifications((prev) => prev.filter((n) => n.id !== id));
    if (target && !target.read) {
      setUnreadCountApi((c) => Math.max(0, c - 1));
    }
    await apiClient.delete(`/api/notifications/${id}`).catch(() => {});
  };

  const handleTogglePref = async (key: keyof NotificationPreferences) => {
    if (!prefs) return;
    const nextVal = !prefs[key];
    setPrefsSaving(true);
    setPushStatusMsg(null);
    try {
      const res = await apiClient.put('/api/notifications/preferences', { [key]: nextVal });
      if (res.data?.success && res.data?.data) {
        setPrefs(res.data.data);
      }
      if (key === 'pushNotifications' && nextVal) {
        const token = await requestFcmPushToken();
        if (token) {
          await apiClient.post('/api/notifications/fcm-token', {
            token,
            platform: 'web',
            deviceLabel: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 80) : 'Web Browser',
          });
          setPushStatusMsg('Browser push notifications enabled for this device.');
        } else {
          setPushStatusMsg('Preference saved. Configure NEXT_PUBLIC_FIREBASE_VAPID_KEY & grant browser permission to receive Web Push.');
        }
      }
    } finally {
      setPrefsSaving(false);
    }
  };

  const renderIcon = (type: AppNotificationType) => {
    switch (type) {
      case 'image':
        return (
          <div className="p-2 rounded-xl bg-cyan-500/10 border border-cyan-500/25 text-cyan-500 shrink-0">
            <ImageIcon size={14} />
          </div>
        );
      case 'ai':
        return (
          <div className="p-2 rounded-xl bg-[#2563EB]/10 border border-[#2563EB]/25 text-[#2563EB] shrink-0">
            <Sparkles size={14} />
          </div>
        );
      case 'billing':
        return (
          <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-500 shrink-0">
            <CreditCard size={14} />
          </div>
        );
      case 'security':
      case 'system':
        return (
          <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-500 shrink-0">
            <ShieldCheck size={14} />
          </div>
        );
      default:
        return (
          <div className="p-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-secondary)] shrink-0">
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
            ? 'bg-[#2563EB]/15 border-[#2563EB]/40 text-[#2563EB]'
            : 'bg-[var(--bg-card)] hover:bg-[var(--bg-secondary)] border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`}
        title="Notifications"
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
      >
        <Bell size={18} className={ringing ? 'animate-bounce' : ''} />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#2563EB] text-white text-[10px] font-bold flex items-center justify-center shadow-sm">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-[360px] max-w-[92vw] rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-2xl z-50 overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--border-default)] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[var(--text-primary)]">
                {view === 'inbox' ? 'Notifications' : 'Notification Preferences'}
              </span>
              {view === 'inbox' && unreadCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-[#2563EB]/10 text-[#2563EB] text-[10px] font-bold">
                  {unreadCount} new
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              {view === 'inbox' && unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  title="Mark all as read"
                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] cursor-pointer"
                >
                  <CheckCheck size={14} />
                </button>
              )}
              {view === 'inbox' && onClearAll && mergedNotifications.length > 0 && (
                <button
                  type="button"
                  onClick={onClearAll}
                  title="Clear local list"
                  className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-500 hover:bg-[var(--bg-secondary)] cursor-pointer"
                >
                  <Trash2 size={14} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setView((v) => (v === 'inbox' ? 'preferences' : 'inbox'))}
                title={view === 'inbox' ? 'Notification preferences' : 'Back to inbox'}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] cursor-pointer"
              >
                <SlidersHorizontal size={14} />
              </button>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] cursor-pointer"
                aria-label="Close notifications"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {view === 'preferences' ? (
            <div className="p-4 space-y-3 text-xs">
              {!prefs ? (
                <div className="py-6 flex items-center justify-center text-[var(--text-muted)] gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Loading preferences...
                </div>
              ) : (
                <>
                  {[
                    { key: 'emailNotifications' as const, label: 'Transactional Emails', icon: Mail },
                    { key: 'pushNotifications' as const, label: 'Browser Push (FCM)', icon: Smartphone },
                    { key: 'inAppNotifications' as const, label: 'In-App Inbox Alerts', icon: Bell },
                    { key: 'securityAlerts' as const, label: 'Security & Login Alerts', icon: ShieldCheck },
                    { key: 'billingAlerts' as const, label: 'Billing & Subscriptions', icon: CreditCard },
                    { key: 'aiTaskAlerts' as const, label: 'AI, Resume & Interview Tasks', icon: Sparkles },
                  ].map(({ key, label, icon: Icon }) => (
                    <div
                      key={key}
                      className="flex items-center justify-between p-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]"
                    >
                      <span className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                        <Icon size={14} className="text-[#2563EB]" />
                        {label}
                      </span>
                      <button
                        type="button"
                        disabled={prefsSaving}
                        onClick={() => void handleTogglePref(key)}
                        className={`w-9 h-5 rounded-full transition-colors p-0.5 cursor-pointer ${
                          prefs[key] ? 'bg-[#2563EB]' : 'bg-zinc-500/40'
                        }`}
                      >
                        <span
                          className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                            prefs[key] ? 'translate-x-4' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                  ))}
                  {pushStatusMsg && (
                    <p className="text-[11px] text-[#2563EB] bg-[#2563EB]/10 p-2 rounded-lg">{pushStatusMsg}</p>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="max-h-[380px] overflow-y-auto divide-y divide-[var(--border-default)]">
              {loading && mergedNotifications.length === 0 ? (
                <div className="py-10 flex items-center justify-center text-xs text-[var(--text-muted)] gap-2">
                  <Loader2 className="w-4 h-4 animate-spin" /> Loading notifications...
                </div>
              ) : mergedNotifications.length === 0 ? (
                <div className="py-10 px-4 text-center">
                  <Bell className="w-7 h-7 text-[var(--text-muted)] mx-auto mb-2 opacity-50" />
                  <p className="text-xs font-medium text-[var(--text-primary)]">You&apos;re all caught up</p>
                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    Real-time security, billing, and AI task notifications appear here.
                  </p>
                </div>
              ) : (
                mergedNotifications.map((n) => (
                  <div
                    key={n.id}
                    className={`p-3.5 flex items-start gap-3 transition-colors ${
                      n.read ? 'opacity-75' : 'bg-[#2563EB]/[0.04]'
                    }`}
                  >
                    {renderIcon(n.type)}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => void handleMarkRead(n.id)}
                          className="text-left text-xs font-semibold text-[var(--text-primary)] hover:text-[#2563EB] cursor-pointer"
                        >
                          {n.title}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(n.id)}
                          title="Delete notification"
                          className="text-[var(--text-muted)] hover:text-rose-500 p-0.5 cursor-pointer shrink-0"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                      <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">{n.description}</p>
                      <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px] text-[var(--text-muted)]">
                        <span>{new Date(n.timestamp).toLocaleString()}</span>
                        <div className="flex items-center gap-1.5">
                          {n.emailStatus && n.emailStatus !== 'skipped' && (
                            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                              Email: {n.emailStatus}
                            </span>
                          )}
                          {n.link && (
                            <Link
                              href={n.link}
                              onClick={() => {
                                void handleMarkRead(n.id);
                                setIsOpen(false);
                              }}
                              className="inline-flex items-center text-[#2563EB] font-semibold"
                            >
                              Open <ChevronRight size={11} />
                            </Link>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                ))
              )}

              {apiNotifications.length < totalApi && (
                <div className="p-2.5 text-center">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void fetchNotifications(page + 1, true)}
                    className="text-[11px] font-semibold text-[#2563EB] hover:underline cursor-pointer"
                  >
                    {loading ? 'Loading...' : 'Load older notifications'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
