'use client';

import { useState, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Code2, CheckCircle2 } from 'lucide-react';
import BackgroundVideo from '@/components/BackgroundVideo';
import { PasswordPairFields, evaluatePasswordStrength } from '@/components/PasswordFields';
import { apiClient } from '@/lib/apiClient';
import { useToast } from '@/providers/ToastProvider';

function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token');
  const toast = useToast();

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  const strength = evaluatePasswordStrength(password);
  const canSubmit = Boolean(token) && strength.valid && password === confirmPassword;

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!token) {
      setError('Missing password reset token. Please use the link from your email.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      toast.showWarning('Password Mismatch', 'The entered passwords do not match.');
      return;
    }

    if (!strength.valid) {
      setError('Password must be at least 8 characters and include uppercase, lowercase, and a number.');
      toast.showWarning('Weak Password', 'Please satisfy all password requirements.');
      return;
    }

    setLoading(true);
    try {
      await apiClient.post('/api/auth/reset-password', {
        token,
        password,
      });

      setSuccess(true);
      toast.showSuccess('Password Reset Successful!', 'Redirecting to login screen...');
      setTimeout(() => {
        router.push('/login');
      }, 2500);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } }; message?: string })?.response?.data?.error
          ?.message ||
        (err as { message?: string })?.message ||
        'Failed to reset password. The link may have expired or already been used.';
      setError(msg);
      toast.showError('Password Reset Failed', msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full max-w-md bg-zinc-950/85 backdrop-blur-2xl border border-white/10 rounded-3xl p-5 sm:p-8 shadow-[0_0_80px_rgba(0,0,0,0.9)] z-10 animate-fade-in-up">
      {/* Brand Header */}
      <div className="text-center mb-6">
        <div className="w-12 h-12 rounded-2xl bg-zinc-900 border border-white/15 shadow-md mx-auto mb-3 flex items-center justify-center">
          <Code2 size={22} className="text-blue-400" />
        </div>
        <div className="text-xs font-bold uppercase tracking-wider text-blue-400 mb-1">
          CortexCode
        </div>
        <h1 className="text-2xl font-black mb-1 text-white">Reset Password</h1>
        <p className="text-zinc-400 text-xs font-medium">Configure a secure new password for your account</p>
      </div>

      {!token && !success && (
        <div className="mb-4 p-4 bg-amber-950/60 border border-amber-500/40 text-amber-200 rounded-xl text-xs space-y-2.5">
          <div className="font-semibold">Invalid or missing password reset link.</div>
          <p className="text-amber-200/80">
            This link is missing its security token. Please request a fresh password reset email.
          </p>
          <Link
            href="/forgot-password"
            className="inline-flex items-center justify-center px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-semibold transition-colors"
          >
            Request New Reset Link
          </Link>
        </div>
      )}

      {error && (
        <div className="mb-4 p-3.5 bg-red-950/60 border border-red-500/40 text-red-200 rounded-xl text-xs backdrop-blur-md space-y-2">
          <div>{error}</div>
          <Link
            href="/forgot-password"
            className="inline-block text-blue-400 hover:text-blue-300 font-semibold underline"
          >
            Request a new reset code or link
          </Link>
        </div>
      )}

      {success ? (
        <div className="p-4 bg-emerald-950/50 border border-emerald-500/30 text-emerald-300 rounded-xl text-center text-xs space-y-2">
          <div className="flex justify-center"><CheckCircle2 size={24} className="text-emerald-400" /></div>
          <div className="font-bold">Password Reset Successful!</div>
          <div className="text-zinc-400">Redirecting you to the sign-in screen...</div>
        </div>
      ) : (
        <form onSubmit={handleResetPassword} className="space-y-4">
          <PasswordPairFields
            password={password}
            confirmPassword={confirmPassword}
            onPasswordChange={setPassword}
            onConfirmPasswordChange={setConfirmPassword}
            disabled={loading}
          />

          <button
            type="submit"
            disabled={loading || !canSubmit}
            className="w-full py-3.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold text-sm transition-all duration-300 shadow-[0_0_25px_rgba(37,99,235,0.3)] transform hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50 mt-2 cursor-pointer"
          >
            {loading ? 'Configuring Password...' : 'Reset Password'}
          </button>
        </form>
      )}

      <div className="mt-5 pt-4 border-t border-white/10 text-center text-xs text-zinc-400">
        <Link href="/login" className="text-zinc-300 hover:text-white font-bold transition-colors">
          Back to Login
        </Link>
      </div>
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center relative p-4 sm:p-6 pt-20 sm:pt-6 text-white font-sans">
      <BackgroundVideo />

      {/* Floating Header Back Link */}
      <div className="absolute top-6 left-6 right-6 z-20 flex items-center justify-between">
        <Link
          href="/"
          className="flex items-center gap-2 px-4 py-2 bg-[var(--bg-card)]/90 hover:bg-[var(--bg-hover)] border border-[var(--border-default)] rounded-full text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all backdrop-blur-md"
        >
          <ArrowLeft size={14} /> Back to Home
        </Link>
      </div>

      <Suspense fallback={<div className="text-sm text-zinc-400">Loading reset panel...</div>}>
        <ResetPasswordForm />
      </Suspense>
    </div>
  );
}
