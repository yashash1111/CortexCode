'use client';

import React, { createContext, useContext, useCallback, useState, useRef } from 'react';
import { CheckCircle2, AlertCircle, AlertTriangle, Info, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'info' | 'warning';

export interface ToastMessage {
  id: string;
  type: ToastType;
  title: string;
  description?: string;
  duration?: number;
  exiting?: boolean;
}

interface ToastContextValue {
  showToast: (title: string, description?: string, type?: ToastType, duration?: number) => void;
  showSuccess: (title: string, description?: string) => void;
  showError: (title: string, description?: string) => void;
  showInfo: (title: string, description?: string) => void;
  showWarning: (title: string, description?: string) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

const TOAST_STYLES: Record<
  ToastType,
  {
    container: string;
    iconWrap: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  success: {
    container:
      'border-emerald-500/35 bg-[var(--bg-card)]/95 text-[var(--text-primary)] shadow-[0_12px_32px_rgba(16,185,129,0.16)]',
    iconWrap: 'bg-emerald-500/15 text-emerald-500',
    Icon: CheckCircle2,
  },
  error: {
    container:
      'border-rose-500/35 bg-[var(--bg-card)]/95 text-[var(--text-primary)] shadow-[0_12px_32px_rgba(244,63,94,0.18)]',
    iconWrap: 'bg-rose-500/15 text-rose-500',
    Icon: AlertCircle,
  },
  warning: {
    container:
      'border-amber-500/35 bg-[var(--bg-card)]/95 text-[var(--text-primary)] shadow-[0_12px_32px_rgba(245,158,11,0.16)]',
    iconWrap: 'bg-amber-500/15 text-amber-500',
    Icon: AlertTriangle,
  },
  info: {
    container:
      'border-sky-500/35 bg-[var(--bg-card)]/95 text-[var(--text-primary)] shadow-[0_12px_32px_rgba(14,165,233,0.16)]',
    iconWrap: 'bg-sky-500/15 text-sky-500',
    Icon: Info,
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const recentKeysRef = useRef<Map<string, number>>(new Map());
  const timersRef = useRef<Set<number>>(new Set());

  React.useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const t of timers) {
        window.clearTimeout(t);
      }
      timers.clear();
    };
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)));
    const timer = window.setTimeout(() => {
      timersRef.current.delete(timer);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 220);
    timersRef.current.add(timer);
  }, []);

  const showToast = useCallback(
    (title: string, description?: string, type: ToastType = 'info', duration = 3500) => {
      const dedupeKey = `${type}:${title}:${description || ''}`;
      const now = Date.now();
      const lastSeen = recentKeysRef.current.get(dedupeKey);
      if (lastSeen && now - lastSeen < 2500) {
        return;
      }
      if (recentKeysRef.current.size > 50) {
        for (const [k, ts] of recentKeysRef.current.entries()) {
          if (now - ts > 10_000) recentKeysRef.current.delete(k);
        }
      }
      recentKeysRef.current.set(dedupeKey, now);

      const id = `toast-${now}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-4), { id, type, title, description, duration }]);

      const timer = window.setTimeout(() => {
        timersRef.current.delete(timer);
        dismissToast(id);
      }, duration);
      timersRef.current.add(timer);
    },
    [dismissToast]
  );

  const showSuccess = useCallback(
    (title: string, description?: string) => showToast(title, description, 'success', 3500),
    [showToast]
  );
  const showError = useCallback(
    (title: string, description?: string) => showToast(title, description, 'error', 4000),
    [showToast]
  );
  const showInfo = useCallback(
    (title: string, description?: string) => showToast(title, description, 'info', 3500),
    [showToast]
  );
  const showWarning = useCallback(
    (title: string, description?: string) => showToast(title, description, 'warning', 3800),
    [showToast]
  );

  return (
    <ToastContext.Provider value={{ showToast, showSuccess, showError, showInfo, showWarning }}>
      {children}

      {/* Global Top-Right Toast Stack */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          aria-label="Notifications"
          className="fixed top-4 right-4 z-[220] flex flex-col gap-2.5 w-[calc(100vw-2rem)] max-w-sm pointer-events-none"
        >
          {toasts.map((toast) => {
            const style = TOAST_STYLES[toast.type];
            const Icon = style.Icon;
            return (
              <div
                key={toast.id}
                role="status"
                className={`pointer-events-auto flex items-start gap-3 rounded-2xl border px-3.5 py-3 backdrop-blur-xl transition-all duration-200 ${
                  style.container
                } ${
                  toast.exiting
                    ? 'opacity-0 translate-x-4 scale-95'
                    : 'opacity-100 translate-x-0 scale-100'
                }`}
              >
                <div className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${style.iconWrap}`}>
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold leading-snug text-[var(--text-primary)]">
                    {toast.title}
                  </p>
                  {toast.description && (
                    <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)] break-words">
                      {toast.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismissToast(toast.id)}
                  aria-label="Dismiss notification"
                  className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return context;
}
