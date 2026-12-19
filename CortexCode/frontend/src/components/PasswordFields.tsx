'use client';

import { useState } from 'react';
import { Eye, EyeOff, Lock, CheckCircle2, AlertCircle } from 'lucide-react';

export function evaluatePasswordStrength(password: string) {
  const checks = {
    length: password.length >= 8,
    upper: /[A-Z]/.test(password),
    lower: /[a-z]/.test(password),
    number: /[0-9]/.test(password),
  };
  const passed = Object.values(checks).filter(Boolean).length;
  const valid = passed === 4;
  const label =
    passed <= 1 ? 'Weak' : passed === 2 ? 'Fair' : passed === 3 ? 'Good' : 'Strong';
  return { checks, passed, valid, label };
}

export function PasswordPairFields({
  password,
  confirmPassword,
  onPasswordChange,
  onConfirmPasswordChange,
  disabled = false,
}: {
  password: string;
  confirmPassword: string;
  onPasswordChange: (val: string) => void;
  onConfirmPasswordChange: (val: string) => void;
  disabled?: boolean;
}) {
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const strength = evaluatePasswordStrength(password);
  const matches = confirmPassword.length > 0 && password === confirmPassword;
  const mismatch = confirmPassword.length > 0 && password !== confirmPassword;

  return (
    <div className="space-y-3.5">
      <div>
        <label
          htmlFor="new-password-input"
          className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
        >
          New Password
        </label>
        <div className="relative">
          <Lock size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            id="new-password-input"
            type={showNew ? 'text' : 'password'}
            value={password}
            onChange={(e) => onPasswordChange(e.target.value)}
            disabled={disabled}
            required
            placeholder="Min 8 chars, upper, lower & number"
            className="w-full pl-9 pr-11 py-3 bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-xl text-sm text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none focus:border-[#2563EB]"
          />
          <button
            type="button"
            onClick={() => setShowNew((v) => !v)}
            aria-label={showNew ? 'Hide new password' : 'Show new password'}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] p-1 cursor-pointer"
          >
            {showNew ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>

        {password.length > 0 && (
          <div className="mt-2 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--text-muted)]">Password strength</span>
              <span
                className={`font-semibold ${
                  strength.valid
                    ? 'text-emerald-500'
                    : strength.passed >= 2
                      ? 'text-amber-500'
                      : 'text-rose-500'
                }`}
              >
                {strength.label}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className={`h-1 rounded-full transition-colors ${
                    idx < strength.passed
                      ? strength.valid
                        ? 'bg-emerald-500'
                        : strength.passed >= 2
                          ? 'bg-amber-500'
                          : 'bg-rose-500'
                      : 'bg-[var(--border-default)]'
                  }`}
                />
              ))}
            </div>
            <div className="text-[10px] text-[var(--text-muted)] flex flex-wrap gap-x-3 gap-y-0.5">
              <span className={strength.checks.length ? 'text-emerald-500' : ''}>8+ chars</span>
              <span className={strength.checks.upper ? 'text-emerald-500' : ''}>Uppercase</span>
              <span className={strength.checks.lower ? 'text-emerald-500' : ''}>Lowercase</span>
              <span className={strength.checks.number ? 'text-emerald-500' : ''}>Number</span>
            </div>
          </div>
        )}
      </div>

      <div>
        <label
          htmlFor="confirm-password-input"
          className="block text-xs font-semibold text-[var(--text-secondary)] mb-1.5"
        >
          Confirm New Password
        </label>
        <div className="relative">
          <Lock size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            id="confirm-password-input"
            type={showConfirm ? 'text' : 'password'}
            value={confirmPassword}
            onChange={(e) => onConfirmPasswordChange(e.target.value)}
            disabled={disabled}
            required
            placeholder="Re-enter your new password"
            className={`w-full pl-9 pr-11 py-3 bg-[var(--bg-secondary)] border rounded-xl text-sm text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none ${
              mismatch
                ? 'border-rose-500/60 focus:border-rose-500'
                : matches
                  ? 'border-emerald-500/60 focus:border-emerald-500'
                  : 'border-[var(--border-default)] focus:border-[#2563EB]'
            }`}
          />
          <button
            type="button"
            onClick={() => setShowConfirm((v) => !v)}
            aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] p-1 cursor-pointer"
          >
            {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
        </div>

        {mismatch && (
          <p className="mt-1.5 flex items-center gap-1 text-[11px] text-rose-500">
            <AlertCircle size={12} /> Passwords do not match.
          </p>
        )}
        {matches && (
          <p className="mt-1.5 flex items-center gap-1 text-[11px] text-emerald-500">
            <CheckCircle2 size={12} /> Passwords match.
          </p>
        )}
      </div>
    </div>
  );
}
