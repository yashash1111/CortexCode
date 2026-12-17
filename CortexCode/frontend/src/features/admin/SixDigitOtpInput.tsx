'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Mail, Loader2, Clock, CheckCircle2, AlertCircle } from 'lucide-react';

interface SixDigitOtpInputProps {
  value: string;
  onChange: (code: string) => void;
  onRequestOtp: () => Promise<{ ok: boolean; expiresAt?: string; cooldownSeconds?: number; error?: string }>;
  disabled?: boolean;
  label?: string;
}

export function SixDigitOtpInput({
  value,
  onChange,
  onRequestOtp,
  disabled = false,
  label = '6-Digit Email OTP',
}: SixDigitOtpInputProps) {
  const [digits, setDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(null);
  const [remainingSec, setRemainingSec] = useState(0);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [hasSentOnce, setHasSentOnce] = useState(false);
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);

  // Sync external reset (e.g. after form submit)
  useEffect(() => {
    if (value === '') {
      setDigits(['', '', '', '', '', '']);
    }
  }, [value]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setInterval(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  useEffect(() => {
    if (!expiresAtMs) {
      setRemainingSec(0);
      return;
    }
    const update = () => {
      const diff = Math.max(0, Math.floor((expiresAtMs - Date.now()) / 1000));
      setRemainingSec(diff);
    };
    update();
    const t = setInterval(update, 1000);
    return () => clearInterval(t);
  }, [expiresAtMs]);

  const commitDigits = (next: string[]) => {
    setDigits(next);
    onChange(next.join(''));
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
      // Handle paste/autofill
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

  const handleSendOrResend = async () => {
    if (sending || cooldown > 0 || disabled) return;
    // Immediately clear all six old OTP input fields and reset state
    setDigits(['', '', '', '', '', '']);
    onChange('');
    setFeedback(null);
    setSending(true);

    try {
      const res = await onRequestOtp();
      if (res.ok) {
        setHasSentOnce(true);
        setCooldown(res.cooldownSeconds || 60);
        setExpiresAtMs(res.expiresAt ? new Date(res.expiresAt).getTime() : Date.now() + 10 * 60 * 1000);
        setFeedback({
          type: 'success',
          text: hasSentOnce
            ? 'New 6-digit OTP sent. Previous code has been invalidated.'
            : '6-digit OTP sent to your Super Admin email.',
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
          {expiresAtMs && remainingSec > 0 && (
            <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[var(--text-muted)]">
              <Clock className="w-3 h-3 text-[#2563EB]" />
              Expires {mins}:{secs}
            </span>
          )}
          <button
            type="button"
            onClick={() => void handleSendOrResend()}
            disabled={sending || cooldown > 0 || disabled}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-primary)] hover:border-[#2563EB]/50 hover:text-[#2563EB] transition-all cursor-pointer disabled:opacity-50"
          >
            {sending ? <Loader2 className="w-3 h-3 animate-spin" /> : <Mail className="w-3 h-3" />}
            {sending ? 'Sending...' : cooldown > 0 ? `Resend in ${cooldown}s` : hasSentOnce ? 'Resend OTP' : 'Send OTP'}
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
            autoComplete="one-time-code"
            maxLength={1}
            disabled={disabled}
            value={d}
            onChange={(e) => handleDigitChange(idx, e.target.value)}
            onKeyDown={(e) => handleKeyDown(idx, e)}
            onPaste={handlePaste}
            aria-label={`OTP digit ${idx + 1}`}
            className="h-11 w-full text-center text-sm font-mono font-bold rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB] focus:ring-2 focus:ring-[#2563EB]/25 transition-all"
          />
        ))}
      </div>

      {feedback && (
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
