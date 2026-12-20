'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mail, Loader2, Clock, CheckCircle2, AlertCircle } from 'lucide-react';

interface SixDigitOtpInputProps {
  value: string;
  onChange: (code: string) => void;
  onRequestOtp: () => Promise<{ ok: boolean; expiresAt?: string; cooldownSeconds?: number; error?: string }>;
  onComplete?: (code: string) => Promise<{ ok: boolean; message?: string } | void> | void;
  disabled?: boolean;
  label?: string;
  initialExpiresAt?: string | null;
  initialSent?: boolean;
}

export function SixDigitOtpInput({
  value,
  onChange,
  onRequestOtp,
  onComplete,
  disabled = false,
  label = '6-Digit Email OTP',
  initialExpiresAt = null,
  initialSent = false,
}: SixDigitOtpInputProps) {
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyState, setVerifyState] = useState<'idle' | 'verifying' | 'success' | 'error'>('idle');
  const [cooldown, setCooldown] = useState(0);
  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(
    initialExpiresAt ? new Date(initialExpiresAt).getTime() : null
  );
  const [remainingSec, setRemainingSec] = useState(() =>
    initialExpiresAt ? Math.max(0, Math.floor((new Date(initialExpiresAt).getTime() - Date.now()) / 1000)) : 0
  );
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [hasSentOnce, setHasSentOnce] = useState(initialSent);
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const lastVerifiedCodeRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);

  useEffect(() => {
    if (initialExpiresAt) {
      const ms = new Date(initialExpiresAt).getTime();
      if (!Number.isNaN(ms)) {
        queueMicrotask(() => {
          setExpiresAtMs(ms);
          setRemainingSec(Math.max(0, Math.floor((ms - Date.now()) / 1000)));
          setHasSentOnce(true);
        });
      }
    }
  }, [initialExpiresAt]);

  useEffect(() => {
    if (initialSent) {
      queueMicrotask(() => setHasSentOnce(true));
      setTimeout(() => inputsRef.current[0]?.focus(), 50);
    }
  }, [initialSent]);

  useEffect(() => {
    if (value === '') {
      queueMicrotask(() => {
        setDigits(['', '', '', '', '', '']);
        lastVerifiedCodeRef.current = null;
        setVerifyState('idle');
      });
    }
  }, [value]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  useEffect(() => {
    if (!expiresAtMs) {
      queueMicrotask(() => setRemainingSec(0));
      return;
    }
    const update = () => {
      const diff = Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000));
      setRemainingSec(diff);
    };
    queueMicrotask(update);
    const t = setInterval(update, 1000);
    return () => clearInterval(t);
  }, [expiresAtMs]);

  const triggerAutoVerify = useCallback(
    async (code: string) => {
      if (!onComplete || code.length !== 6 || verifying || disabled || inFlightRef.current) return;
      if (lastVerifiedCodeRef.current === code) return;

      inFlightRef.current = true;
      lastVerifiedCodeRef.current = code;
      setVerifying(true);
      setVerifyState('verifying');
      setFeedback(null);

      try {
        const res = await onComplete(code);
        if (res && typeof res === 'object' && 'ok' in res) {
          if (res.ok) {
            setVerifyState('success');
            setFeedback({ type: 'success', text: res.message || 'OTP verified successfully.' });
          } else {
            setVerifyState('error');
            setFeedback({ type: 'error', text: res.message || 'Invalid or expired OTP. Please try again.' });
            lastVerifiedCodeRef.current = null;
          }
        } else {
          setVerifyState('idle');
        }
      } catch {
        setVerifyState('error');
        setFeedback({ type: 'error', text: 'OTP verification failed. Please retry.' });
        lastVerifiedCodeRef.current = null;
      } finally {
        inFlightRef.current = false;
        setVerifying(false);
      }
    },
    [onComplete, verifying, disabled]
  );

  const commitDigits = (next: string[]) => {
    setDigits(next);
    const joined = next.join('');
    onChange(joined);
    if (joined.length < 6) {
      lastVerifiedCodeRef.current = null;
      if (verifyState !== 'idle') setVerifyState('idle');
    } else if (/^\d{6}$/.test(joined)) {
      void triggerAutoVerify(joined);
    }
  };

  const handleDigitChange = (index: number, raw: string) => {
    const cleaned = raw.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...digits];
      next[index] = '';
      commitDigits(next);
      return;
    }

    if (cleaned.length > 1) {
      const next = [...digits];
      for (let i = 0; i < 6 - index && i < cleaned.length; i++) {
        next[index + i] = cleaned[i];
      }
      commitDigits(next);
      const focusIdx = Math.min(5, index + cleaned.length);
      inputsRef.current[focusIdx]?.focus();
      return;
    }

    const next = [...digits];
    next[index] = cleaned;
    commitDigits(next);
    if (index < 5) {
      inputsRef.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      inputsRef.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      inputsRef.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      inputsRef.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i++) {
      next[i] = pasted[i];
    }
    commitDigits(next);
    inputsRef.current[Math.min(5, pasted.length)]?.focus();
  };

  const isExpired = Boolean(hasSentOnce && expiresAtMs !== null && remainingSec === 0);
  const effectiveCooldown = isExpired ? 0 : cooldown;

  const handleSendOrResend = async () => {
    if (sending || effectiveCooldown > 0 || disabled) return;
    setDigits(['', '', '', '', '', '']);
    onChange('');
    lastVerifiedCodeRef.current = null;
    setVerifyState('idle');
    setFeedback(null);
    setSending(true);
    try {
      const res = await onRequestOtp();
      if (res.ok) {
        setHasSentOnce(true);
        setCooldown(res.cooldownSeconds ?? 30);
        setExpiresAtMs(res.expiresAt ? new Date(res.expiresAt).getTime() : Date.now() + 30 * 1000);
        setFeedback({
          type: 'success',
          text: hasSentOnce
            ? 'New 6-digit OTP sent. Previous code has been invalidated.'
            : '6-digit OTP sent to your email.',
        });
        setTimeout(() => inputsRef.current[0]?.focus(), 40);
      } else {
        setFeedback({ type: 'error', text: res.error || 'Failed to send OTP.' });
      }
    } catch {
      setFeedback({ type: 'error', text: 'Failed to send OTP.' });
    } finally {
      setSending(false);
    }
  };

  const mins = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const secs = String(remainingSec % 60).padStart(2, '0');

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <label className="text-[11px] font-semibold text-[var(--text-secondary)]">{label}</label>
        <div className="flex items-center gap-2">
          {expiresAtMs !== null && remainingSec > 0 && (
            <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[var(--text-muted)]">
              <Clock className="w-3 h-3 text-[#2563EB]" />
              Expires {mins}:{secs}
            </span>
          )}
          {isExpired && (
            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-500">
              Code expired
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleSendOrResend()}
            disabled={sending || effectiveCooldown > 0 || disabled}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-primary)] hover:border-[#2563EB]/50 hover:text-[#2563EB] transition-all cursor-pointer disabled:opacity-50"
          >
            {sending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Mail className="w-3 h-3" />}
            {sending
              ? 'Sending...'
              : effectiveCooldown > 0
                ? `Resend in ${effectiveCooldown}s`
                : hasSentOnce
                  ? 'Resend Email'
                  : 'Send OTP'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-6 gap-2">
        {digits.map((d, idx) => (
          <input
            key={idx}
            ref={(el) => {
              inputsRef.current[idx] = el;
            }}
            type="text"
            inputMode="numeric"
            autoComplete={idx === 0 ? 'one-time-code' : 'off'}
            disabled={disabled || verifying || verifyState === 'success'}
            value={d}
            onChange={(e) => handleDigitChange(idx, e.target.value)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
            onPaste={handlePaste}
            aria-label={`OTP digit ${idx + 1}`}
            className={`h-11 w-full text-center text-sm font-mono font-bold rounded-xl bg-[var(--bg-secondary)] border text-[var(--text-primary)] focus:outline-none focus:ring-2 transition-all ${
              verifyState === 'error'
                ? 'border-rose-500/60 focus:border-rose-500 focus:ring-rose-500/20'
                : verifyState === 'success'
                  ? 'border-emerald-500/60 focus:border-emerald-500 focus:ring-emerald-500/20'
                  : 'border-[var(--border-default)] focus:border-[#2563EB] focus:ring-[#2563EB]/25'
            }`}
          />
        ))}
      </div>

      {verifyState === 'verifying' && (
        <div className="flex items-center gap-1.5 text-[11px] px-2.5 py-1.5 rounded-lg border bg-sky-500/10 border-sky-500/25 text-sky-400">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span>Verifying 6-digit code automatically...</span>
        </div>
      )}

      {feedback && verifyState !== 'verifying' && (
        <div
          className={`flex items-center gap-1.5 text-[11px] px-2.5 py-1.5 rounded-lg border ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-500'
              : 'bg-rose-500/10 border-rose-500/25 text-rose-500'
          }`}
        >
          {feedback.type === 'success' ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
}
