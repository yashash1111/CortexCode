'use client';

import React, { useEffect, useRef, useState } from 'react';
import { LogOut, Loader2, X } from 'lucide-react';

interface SignOutModalProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}

export default function SignOutModal({ open, onCancel, onConfirm }: SignOutModalProps) {
  const [signingOut, setSigningOut] = useState(false);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      setSigningOut(false);
      return;
    }
    const timer = setTimeout(() => cancelBtnRef.current?.focus(), 30);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !signingOut) {
        onCancel();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, signingOut, onCancel]);

  if (!open) return null;

  const handleConfirm = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await onConfirm();
    } catch {
      setSigningOut(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="signout-dialog-title"
      aria-describedby="signout-dialog-desc"
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
      onClick={() => {
        if (!signingOut) onCancel();
      }}
    >
      <div
        className="relative w-full max-w-sm rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-6 shadow-2xl text-[var(--text-primary)] animate-auth-card"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={onCancel}
          disabled={signingOut}
          aria-label="Close sign out dialog"
          className="absolute top-4 right-4 p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer disabled:opacity-50"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="w-11 h-11 rounded-2xl bg-rose-500/12 border border-rose-500/25 flex items-center justify-center text-rose-500 mb-4">
          <LogOut className="w-5 h-5" />
        </div>

        <h2 id="signout-dialog-title" className="text-lg font-bold text-[var(--text-primary)]">
          Sign out of CortexCode?
        </h2>
        <p id="signout-dialog-desc" className="text-xs text-[var(--text-muted)] mt-1.5 leading-relaxed">
          You will be signed out of your account on this device and returned to the login screen.
        </p>

        <div className="flex items-center justify-end gap-2.5 mt-6">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onCancel}
            disabled={signingOut}
            className="px-4 py-2 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)] transition-all active:scale-95 focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40 cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={signingOut}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-md shadow-rose-600/20 transition-all active:scale-95 focus:outline-none focus:ring-2 focus:ring-rose-500/50 cursor-pointer disabled:opacity-60"
          >
            {signingOut ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Signing Out...</span>
              </>
            ) : (
              <span>Sign Out</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
