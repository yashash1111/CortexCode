'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, KeyRound, CheckCircle2, RefreshCw, Send, Loader2 } from 'lucide-react';
import BackgroundVideo from '@/components/BackgroundVideo';
import { SixDigitOtpInput } from '@/features/admin/SixDigitOtpInput';
import { PasswordPairFields, evaluatePasswordStrength } from '@/components/PasswordFields';
import { useToast } from '@/providers/ToastProvider';
import { apiClient } from '@/lib/apiClient';

export default function ForgotPasswordPage() {
  const router = useRouter();
  const toast = useToast();

  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [submittedMessage, setSubmittedMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [otpCode, setOtpCode] = useState('');
  const [otpExpiresAt, setOtpExpiresAt] = useState<string | null>(null);
  const [otpVerified, setOtpVerified] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetSuccess, setResetSuccess] = useState(false);

  const RESET_STORAGE_KEY = 'cortexcode_pwd_reset_flow';

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = sessionStorage.getItem(RESET_STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as {
        email?: string;
        expiresAt?: string;
        message?: string;
      };
      if (saved?.email) {
        queueMicrotask(() => {
          setEmail(saved.email!);
          setOtpExpiresAt(saved.expiresAt || null);
          setSubmittedMessage(saved.message || '');
          setSubmitted(true);
        });
      }
    } catch {
      // ignore invalid session cache
    }
  }, []);

  const getApiErrMsg = (err: unknown, fallback: string) =>
    (err as { response?: { data?: { error?: { message?: string } } }; message?: string })?.response?.data?.error
      ?.message ||
    (err as { message?: string })?.message ||
    fallback;

  const postForgotPassword = async (targetEmail: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      return await apiClient.post(
        '/api/auth/forgot-password',
        { email: targetEmail.trim().toLowerCase() },
        { timeout: 15000, signal: controller.signal }
      );
    } finally {
      clearTimeout(timer);
    }
  };

  const requestResetOtp = async () => {
    try {
      const normalized = email.trim().toLowerCase();
      const res = await postForgotPassword(normalized);
      const expiresAt = res.data?.data?.expiresAt as string | undefined;
      if (expiresAt) setOtpExpiresAt(expiresAt);
      const serverMsg =
        res.data?.message ||
        `A 6-digit reset OTP and link have been sent to ${normalized}.`;
      try {
        sessionStorage.setItem(
          RESET_STORAGE_KEY,
          JSON.stringify({ email: normalized, expiresAt: expiresAt || null, message: serverMsg })
        );
      } catch { /* ignore */ }
      toast.showSuccess('Reset Code Sent', serverMsg);
      return { ok: true, expiresAt, cooldownSeconds: 30 };
    } catch (err: unknown) {
      const isTimeout =
        (err as { code?: string })?.code === 'ECONNABORTED' ||
        (err as { code?: string })?.code === 'ERR_CANCELED';
      const msg = isTimeout
        ? 'The request timed out. Please check your connection and try again.'
        : getApiErrMsg(err, 'Failed to send reset code.');
      toast.showError('Request Failed', msg);
      return { ok: false, error: msg };
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      setError('Please enter your registered email address.');
      return;
    }
    setEmail(normalized);
    setLoading(true);
    setError('');
    setOtpCode('');
    setOtpVerified(false);

    try {
      const res = await postForgotPassword(normalized);
      const expiresAt = res.data?.data?.expiresAt as string | undefined;
      if (expiresAt) setOtpExpiresAt(expiresAt);
      const serverMsg =
        res.data?.message ||
        `A 6-digit reset OTP and link have been sent to ${normalized}.`;
      setSubmittedMessage(serverMsg);
      setSubmitted(true);
      try {
        sessionStorage.setItem(
          RESET_STORAGE_KEY,
          JSON.stringify({ email: normalized, expiresAt: expiresAt || null, message: serverMsg })
        );
      } catch { /* ignore */ }
      toast.showSuccess('Reset Instructions Sent', serverMsg);
    } catch (err: unknown) {
      const isTimeout =
        (err as { code?: string })?.code === 'ECONNABORTED' ||
        (err as { code?: string })?.code === 'ERR_CANCELED';
      const msg = isTimeout
        ? 'The request timed out. Please check your connection and try again.'
        : getApiErrMsg(err, 'Unable to send reset instructions right now. Please try again.');
      setError(msg);
      toast.showError('Request Failed', msg);
    } finally {
      setLoading(false);
    }
  };

  const handleAutoVerifyOtp = async (code: string) => {
    try {
      await apiClient.post('/api/auth/verify-reset-otp', { email, otp: code });
      setOtpVerified(true);
      toast.showSuccess('OTP Verified', 'Enter your new password below.');
      return { ok: true, message: 'Code verified. Set your new password below.' };
    } catch (err: unknown) {
      setOtpVerified(false);
      const msg = getApiErrMsg(err, 'Invalid or expired 6-digit OTP.');
      toast.showError('Invalid OTP', msg);
      return { ok: false, message: msg };
    }
  };

  const passwordStrength = evaluatePasswordStrength(newPassword);
  const canSubmitReset =
    passwordStrength.valid && confirmNewPassword.length > 0 && newPassword === confirmNewPassword;

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordStrength.valid) {
      setError('Password must be at least 8 characters and include uppercase, lowercase, and a number.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('Passwords do not match.');
      return;
    }
    setResetting(true);
    setError('');
    try {
      await apiClient.post('/api/auth/reset-password', {
        email,
        otp: otpCode,
        password: newPassword,
      });
      setResetSuccess(true);
      try {
        sessionStorage.removeItem(RESET_STORAGE_KEY);
      } catch { /* ignore */ }
      toast.showSuccess('Password Reset', 'Redirecting you to login...');
      setTimeout(() => router.push('/login'), 1500);
    } catch (err: unknown) {
      const msg = getApiErrMsg(err, 'Failed to reset password.');
      setError(msg);
      toast.showError('Reset Failed', msg);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center relative p-4 sm:p-6 pt-20 sm:pt-6 text-[var(--text-primary)] font-sans">
      <BackgroundVideo variant="home" />

      <div className="absolute top-6 left-6 right-6 z-20 flex items-center justify-between animate-nav-enter">
        <Link
          href="/login"
          className="flex items-center gap-2 px-4 py-2 bg-[var(--bg-card)]/90 hover:bg-[var(--bg-hover)] border border-[var(--border-default)] rounded-full text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all backdrop-blur-md"
        >
          <ArrowLeft size={14} /> Back to Login
        </Link>
      </div>

      <div className="w-full max-w-md bg-[var(--bg-card)]/95 backdrop-blur-2xl border border-[var(--border-default)] rounded-3xl p-5 sm:p-8 shadow-[var(--shadow-lg)] z-10 animate-auth-card">
        <div className="text-center mb-7">
          <div className="relative w-14 h-14 mx-auto mb-4 flex items-center justify-center">
            <div className="w-full h-full rounded-2xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-center justify-center">
              <KeyRound size={24} className="text-sky-400" />
            </div>
          </div>
          <div className="text-[11px] font-bold uppercase tracking-wider text-sky-400 mb-1">
            Account Security
          </div>
          <h1 className="text-2xl font-black mb-1 text-[var(--text-primary)]">Password Recovery</h1>
          <p className="text-[var(--text-muted)] text-xs font-medium">
            {submitted
              ? submittedMessage || `Enter the 6-digit code sent to ${email}`
              : 'Enter your email address to receive a 6-digit verification code'}
          </p>
        </div>

        {error && (
          <div className="mb-4 p-3.5 bg-rose-500/10 border border-rose-500/30 text-rose-400 rounded-xl text-xs space-y-1.5">
            <div>{error}</div>
            {error.includes('create an account') && (
              <div>
                <Link href="/register" className="font-semibold text-sky-400 hover:text-sky-300 underline">
                  Create an account
                </Link>
              </div>
            )}
          </div>
        )}

        {resetSuccess ? (
          <div className="text-center space-y-4">
            <div className="p-5 bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 rounded-2xl text-xs font-medium">
              <CheckCircle2 size={28} className="mx-auto mb-2" />
              Your password has been updated. Redirecting to login...
            </div>
            <Link
              href="/login"
              className="block w-full py-3 bg-[#2563EB] hover:bg-[#1D4ED8] rounded-xl text-xs font-bold text-white text-center"
            >
              Go to Login
            </Link>
          </div>
        ) : submitted ? (
          <div className="space-y-5 animate-fade-in-up">
            <SixDigitOtpInput
              value={otpCode}
              onChange={(code) => {
                setOtpCode(code);
                if (code.length < 6) setOtpVerified(false);
              }}
              onRequestOtp={requestResetOtp}
              onComplete={handleAutoVerifyOtp}
              initialExpiresAt={otpExpiresAt}
              initialSent={true}
              label="6-Digit Verification OTP (30s expiry · auto-verifies)"
            />

            {otpVerified && (
              <form onSubmit={handleResetPassword} className="space-y-4 pt-2 border-t border-[var(--border-default)]">
                <PasswordPairFields
                  password={newPassword}
                  confirmPassword={confirmNewPassword}
                  onPasswordChange={setNewPassword}
                  onConfirmPasswordChange={setConfirmNewPassword}
                  disabled={resetting}
                />
                <button
                  type="submit"
                  disabled={resetting || !canSubmitReset}
                  className="w-full py-3 bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl font-bold text-xs flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {resetting ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  {resetting ? 'Updating Password...' : 'Set New Password'}
                </button>
              </form>
            )}

            <button
              type="button"
              onClick={() => {
                setSubmitted(false);
                setOtpCode('');
                setOtpVerified(false);
                try {
                  sessionStorage.removeItem(RESET_STORAGE_KEY);
                } catch { /* ignore */ }
              }}
              className="w-full py-2.5 bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] rounded-xl text-xs font-semibold text-[var(--text-secondary)] flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw size={13} /> Change Email Address
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1.5">
                Registered Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-4 py-3.5 bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-xl focus:ring-2 focus:ring-[#2563EB]/40 focus:border-[#2563EB] text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none transition-all text-sm"
                placeholder="you@example.com"
                required
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl font-bold text-sm transition-all disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
            >
              {loading ? 'Sending Code...' : 'Send 6-Digit Code'} <Send size={15} />
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
