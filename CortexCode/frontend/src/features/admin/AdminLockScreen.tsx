'use client';

import React, { useState } from 'react';
import { Lock, ShieldAlert, Eye, EyeOff, Loader2, Unlock } from 'lucide-react';
import { apiClient } from '@/lib/apiClient';
import { SixDigitOtpInput } from './SixDigitOtpInput';

interface AdminLockScreenProps {
  adminEmail: string;
  lockedAt?: string | null;
  onUnlocked: () => void;
}

export function AdminLockScreen({ adminEmail, lockedAt, onUnlocked }: AdminLockScreenProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRequestUnlockOtp = async () => {
    if (!password.trim()) {
      const msg = 'Enter your current Super Admin password before requesting an OTP.';
      setError(msg);
      return { ok: false, error: msg };
    }
    setError(null);
    try {
      const res = await apiClient.post(
        '/api/admin/control/otp/request',
        { purpose: 'unlock_admin_session', currentPassword: password },
        { timeout: 25000 }
      );
      return {
        ok: true,
        expiresAt: res.data?.data?.expiresAt,
        cooldownSeconds: res.data?.data?.cooldownSeconds || 60,
      };
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: { message?: string } } } };
      const msg = apiErr?.response?.data?.error?.message || 'Failed to send unlock OTP.';
      setError(msg);
      return {
        ok: false,
        error: msg,
      };
    }
  };

  const verifyAndUnlock = async (codeToUse: string): Promise<{ ok: boolean; message?: string }> => {
    if (unlocking) {
      return { ok: false, message: 'Verification already in progress.' };
    }
    if (!password) {
      const msg = 'Enter your Super Admin password first.';
      setError(msg);
      return { ok: false, message: msg };
    }
    if (codeToUse.length !== 6) {
      const msg = 'Enter the 6-digit email OTP.';
      setError(msg);
      return { ok: false, message: msg };
    }
    setUnlocking(true);
    setError(null);
    try {
      await apiClient.post(
        '/api/admin/control/session/unlock',
        { password, otpCode: codeToUse },
        { timeout: 25000 }
      );
      setPassword('');
      setOtpCode('');
      onUnlocked();
      return { ok: true, message: 'Admin session unlocked.' };
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: { message?: string } } } };
      const msg = apiErr?.response?.data?.error?.message || 'Invalid password or OTP.';
      setError(msg);
      return { ok: false, message: msg };
    } finally {
      setUnlocking(false);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    await verifyAndUnlock(otpCode);
  };

  return (
    <div className="fixed inset-0 z-[9999] bg-[var(--bg-primary)]/95 backdrop-blur-xl flex items-center justify-center p-4">
      <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-2xl overflow-hidden animate-fade-in">
        <div className="h-1.5 w-full bg-gradient-to-r from-amber-500 via-rose-500 to-[#2563EB]" />
        <form onSubmit={handleUnlock} className="p-6 space-y-5">
          <div className="flex items-start gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-amber-500 flex items-center justify-center shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-[var(--text-primary)]">Admin Session Locked</h2>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                Signed in as <strong className="text-[var(--text-primary)]">{adminEmail}</strong>.
                {lockedAt ? ` Locked at ${new Date(lockedAt).toLocaleTimeString()}.` : ''}
              </p>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold text-[var(--text-secondary)]">Super Admin Password</label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full pl-3.5 pr-9 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] cursor-pointer"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          <SixDigitOtpInput
            value={otpCode}
            onChange={setOtpCode}
            onRequestOtp={handleRequestUnlockOtp}
            onComplete={verifyAndUnlock}
            label="Fresh 6-Digit Unlock OTP (auto-verifies on 6th digit)"
          />

          <button
            type="submit"
            disabled={unlocking || !password || otpCode.length !== 6}
            className="w-full py-2.5 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-primary)] text-xs font-semibold transition-all cursor-pointer disabled:opacity-50 inline-flex items-center justify-center gap-2"
          >
            {unlocking ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Verifying &amp; Unlocking...
              </>
            ) : (
              <>
                <Unlock className="w-4 h-4" /> Unlock Manually
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
