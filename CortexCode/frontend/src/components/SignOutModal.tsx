'use client';

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { LogOut, Loader2, X, ShieldCheck } from 'lucide-react';

interface SignOutModalProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}

const emptySubscribe = () => () => {};

export default function SignOutModal({ open, onCancel, onConfirm }: SignOutModalProps) {
  const [signingOut, setSigningOut] = useState(false);
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const [visible, setVisible] = useState(false);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      queueMicrotask(() => {
        setSigningOut(false);
        setVisible(false);
      });
      return;
    }

    const raf = requestAnimationFrame(() => setVisible(true));
    const focusTimer = setTimeout(() => cancelBtnRef.current?.focus(), 60);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !signingOut) {
        onCancel();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(focusTimer);
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, signingOut, onCancel]);

  if (!mounted || !open) return null;

  const handleConfirm = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await onConfirm();
    } catch {
      setSigningOut(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="signout-dialog-title"
      aria-describedby="signout-dialog-desc"
      className={`fixed inset-0 z-[9999] flex items-center justify-center p-4 transition-all duration-200 ${
        visible ? 'bg-black/60 backdrop-blur-md opacity-100' : 'bg-black/0 backdrop-blur-none opacity-0'
      }`}
      onClick={() => {
        if (!signingOut) onCancel();
      }}
    >
      <div
        className={`relative w-full max-w-[400px] overflow-hidden rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-[0_24px_64px_rgba(0,0,0,0.35)] text-[var(--text-primary)] transition-all duration-200 ease-out ${
          visible ? 'opacity-100 scale-100 translate-y-0' : 'opacity-0 scale-95 translate-y-3'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top subtle accent bar */}
        <div className="h-1 w-full bg-gradient-to-r from-rose-500 via-pink-500 to-amber-500" />

        <div className="p-6">
          <button
            type="button"
            onClick={onCancel}
            disabled={signingOut}
            aria-label="Close sign out dialog"
            className="absolute top-4 right-4 p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-secondary)] transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-start gap-4">
            <div className="relative shrink-0">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-center text-rose-500">
                <LogOut className="w-5 h-5" />
              </div>
              <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-center text-emerald-500">
                <ShieldCheck className="w-3 h-3" />
              </span>
            </div>

            <div className="min-w-0 pr-4">
              <h2 id="signout-dialog-title" className="text-base font-bold text-[var(--text-primary)] leading-snug">
                Sign out of CortexCode?
              </h2>
              <p id="signout-dialog-desc" className="text-xs text-[var(--text-secondary)] mt-1.5 leading-relaxed">
                Your current session will be closed on this device and you&apos;ll be returned to the login screen. Your workspace data remains safely saved.
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 mt-6 pt-4 border-t border-[var(--border-default)]">
            <button
              ref={cancelBtnRef}
              type="button"
              onClick={onCancel}
              disabled={signingOut}
              className="px-4 py-2 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)] transition-all duration-150 active:scale-95 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 cursor-pointer disabled:opacity-50"
            >
              Stay Signed In
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={signingOut}
              className="inline-flex items-center justify-center gap-1.5 min-w-[104px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-lg shadow-rose-600/25 transition-all duration-150 active:scale-95 focus:outline-none focus:ring-2 focus:ring-rose-500/50 cursor-pointer disabled:opacity-60"
            >
              {signingOut ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Signing Out...</span>
                </>
              ) : (
                <>
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
