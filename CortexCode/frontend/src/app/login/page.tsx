'use client';

import { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Eye, EyeOff, ArrowLeft, Zap, Lock, Mail, ShieldCheck } from 'lucide-react';
import BackgroundVideo from '@/components/BackgroundVideo';
import { signInWithGoogleFirebase, signInWithGitHubFirebase, checkFirebaseRedirectResult } from '@/lib/firebase';
import { SixDigitOtpInput } from '@/features/admin/SixDigitOtpInput';
import { apiClient } from '@/lib/apiClient';
import { useAuth, type AdminOtpChallenge } from '@/providers/AuthProvider';

function sanitizeRedirectTarget(rawTarget: string | null): string {
  if (!rawTarget) return '/workspace';
  const trimmed = rawTarget.trim();
  // Allow only relative same-origin paths (prevent open redirects like //evil.com or https://...)
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '/workspace';
  }
  return trimmed;
}

function LoginContent() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [adminChallenge, setAdminChallenge] = useState<AdminOtpChallenge | null>(null);
  const [otpMode, setOtpMode] = useState<'admin' | 'oauth'>('admin');
  const [adminOtp, setAdminOtp] = useState('');
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user, loading: authLoading, login, verifyAdminLoginOtp, verifyOAuthOtp, loginWithFirebase, loginDemo } = useAuth();

  const redirectTarget = sanitizeRedirectTarget(
    searchParams.get('redirect') || searchParams.get('next')
  );
  const reasonParam = searchParams.get('reason');
  const idleTimeoutNotice =
    reasonParam === 'admin_idle_timeout' ||
    reasonParam === 'session_revoked' ||
    reasonParam === 'new_admin_login';

  useEffect(() => {
    if (!authLoading && user) {
      router.replace(redirectTarget);
    }
  }, [authLoading, user, redirectTarget, router]);

  useEffect(() => {
    let active = true;

    checkFirebaseRedirectResult()
      .then(async (res) => {
        if (!active || !res?.token) return;
        setLoading(true);
        setError('');
        try {
          const challenge = await loginWithFirebase(res.token, res.githubAccessToken);
          if (challenge?.requiresOtp) {
            setOtpMode('oauth');
            setAdminChallenge(challenge);
            setAdminOtp('');
            return;
          }
          router.replace(redirectTarget);
        } catch (err: unknown) {
          const apiErr = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
          setError(apiErr.response?.data?.error?.message || apiErr.message || 'OAuth sign-in failed.');
        } finally {
          if (active) setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        const msg = err instanceof Error ? err.message : 'OAuth sign-in failed.';
        setError(msg);
      });

    return () => { active = false; };
  }, [redirectTarget, router, loginWithFirebase]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setAdminChallenge(null);
    setAdminOtp('');
    setLoading(true);

    try {
      const res = await login(email, password);
      if (res && res.requiresOtp) {
        setOtpMode('admin');
        setAdminChallenge(res);
        setAdminOtp('');
        return;
      }
      router.replace(redirectTarget);
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: string | { message?: string } } }; message?: string };
      let msg = 'Invalid email or password.';
      if (apiErr.response?.data?.error) {
        const errData = apiErr.response.data.error;
        if (typeof errData === 'string') msg = errData;
        else if (typeof errData.message === 'string') msg = errData.message;
      } else if (apiErr.message) {
        msg = apiErr.message;
      }
      msg = String(msg).replace(/^\{|\}$|^\[|\]$/g, '').trim();
      if (/Can't reach database server|prisma\.|ECONNREFUSED|connect\s+ETIMEDOUT/i.test(msg)) {
        msg = 'Authentication database is currently unavailable. Please try Quick Demo or verify your database connection.';
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleOAuth = async () => {
    setLoading(true);
    setError('');
    try {
      const oauthRes = await signInWithGoogleFirebase();
      if (!oauthRes) return;
      if (!oauthRes.token || !oauthRes.user?.email) {
        throw new Error('Google Sign-In popup did not return a valid verified session.');
      }
      await loginWithFirebase(oauthRes.token);
      router.replace(redirectTarget);
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
      const msg = apiErr.response?.data?.error?.message || apiErr.message || 'Google sign-in was cancelled.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleGitHubFirebaseLogin = async () => {
    setLoading(true);
    setError('');
    try {
      const oauthRes = await signInWithGitHubFirebase();
      if (!oauthRes) return;
      if (!oauthRes.token || !oauthRes.user?.email) {
        throw new Error('GitHub Sign-In popup did not return a valid verified session.');
      }
      const challenge = await loginWithFirebase(oauthRes.token, oauthRes.githubAccessToken);
      if (challenge?.requiresOtp) {
        setOtpMode('oauth');
        setAdminChallenge(challenge);
        setAdminOtp('');
        return;
      }
      router.replace(redirectTarget);
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
      const msg = apiErr.response?.data?.error?.message || apiErr.message || 'GitHub sign-in was cancelled.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleQuickDemoLogin = async () => {
    setLoading(true);
    setError('');
    try {
      await loginDemo();
      router.replace(redirectTarget);
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
      setError(apiErr.response?.data?.error?.message || apiErr.message || 'Quick Demo login is currently unavailable.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendAdminOtp = async () => {
    if (!adminChallenge) return { ok: false, error: 'No active login challenge.' };
    try {
      const endpoint =
        otpMode === 'oauth' ? '/api/auth/oauth/resend-otp' : '/api/auth/admin-login/resend-otp';
      const res = await apiClient.post(endpoint, {
        challengeToken: adminChallenge.challengeToken,
      });
      const d = res.data?.data;
      if (d?.challengeToken) {
        setAdminChallenge({
          requiresOtp: true,
          challengeToken: d.challengeToken,
          expiresAt: d.expiresAt,
          expiresInSeconds: d.expiresInSeconds || 30,
          emailMasked: d.emailMasked || adminChallenge.emailMasked,
        });
      }
      return { ok: true, expiresAt: d?.expiresAt, cooldownSeconds: 30 };
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ||
        'Failed to resend verification code.';
      return { ok: false, error: msg };
    }
  };

  const handleVerifyAdminOtp = async (code: string) => {
    if (!adminChallenge) return { ok: false, message: 'No active login challenge.' };
    try {
      if (otpMode === 'oauth') {
        await verifyOAuthOtp(adminChallenge.challengeToken, code);
      } else {
        await verifyAdminLoginOtp(adminChallenge.challengeToken, code);
      }
      router.replace(redirectTarget);
      return { ok: true, message: '2FA verified. Signing you in...' };
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ||
        'Invalid or expired verification code.';
      return { ok: false, message: msg };
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-between relative p-6 text-white font-sans overflow-x-hidden">
      <BackgroundVideo variant="home" />

      {/* Back Link */}
      <header className="w-full max-w-6xl z-20 flex items-center justify-between animate-nav-enter">
        <Link
          href="/"
          className="flex items-center gap-2 px-4 py-2 bg-[var(--bg-card)]/90 hover:bg-[var(--bg-hover)] border border-[var(--border-default)] rounded-full text-xs font-bold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all backdrop-blur-md"
        >
          <ArrowLeft size={14} /> Home
        </Link>
      </header>

      <main className="z-10 w-full flex flex-col items-center my-auto py-6">
        {/* Brand Header — above the card */}
        <div className="flex flex-col items-center mb-6 text-center animate-auth-brand">
          <div className="flex items-center justify-center gap-3 mb-2">
            <img
              src="/logo.jpg"
              alt="CortexCode"
              className="w-10 h-10 rounded-xl border border-white/20 shadow-md object-cover shrink-0"
            />
            <h1 className="text-3xl sm:text-4xl font-black leading-none tracking-tight text-white drop-shadow-[0_2px_12px_rgba(11,18,32,0.85)]">
              CortexCode
            </h1>
          </div>
          <p className="text-xs font-bold text-white uppercase tracking-widest drop-shadow-[0_2px_8px_rgba(11,18,32,0.9)]">
            AI Developer Workspace
          </p>
        </div>

        {/* Glass Login Card */}
        <div className="w-full max-w-md bg-[var(--bg-card)]/95 backdrop-blur-2xl border border-[var(--border-default)] rounded-3xl p-8 shadow-[var(--shadow-lg)] z-10 animate-auth-card">

        <div className="text-center mb-6">
          <h2 className="text-2xl font-black text-[var(--text-primary)] mb-1">Welcome back</h2>
          <p className="text-[var(--text-muted)] text-xs font-medium">Sign in to your intelligent coding workspace</p>
        </div>

        {idleTimeoutNotice && !error && (
          <div className="mb-5 p-3.5 bg-amber-500/10 border border-amber-500/35 text-amber-400 rounded-xl text-xs font-medium">
            Your admin session was closed after 1 hour of inactivity. Please sign in again.
          </div>
        )}

        {error && (
          <div className="mb-5 p-3.5 bg-red-950/70 border border-red-500/40 text-red-200 rounded-xl text-xs backdrop-blur-md font-medium break-words overflow-hidden">
            {error}
          </div>
        )}

        {/* OAuth Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-5">
          <button
            type="button"
            onClick={handleGoogleOAuth}
            disabled={loading}
            className="flex items-center justify-center gap-2.5 py-3 px-4 bg-zinc-900/90 hover:bg-zinc-800 border border-white/15 hover:border-white/30 rounded-xl text-xs font-bold text-zinc-200 hover:text-white transition-all backdrop-blur-md disabled:opacity-50 shadow-sm whitespace-nowrap"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#EA4335" d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.5 1 3.7 3.6 1.9 7.3l3.7 2.9C6.5 7.4 9 5 12 5z" />
              <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.6h6.5c-.3 1.5-1.1 2.8-2.4 3.7l3.7 2.9c2.2-2 3.7-5 3.7-8.9z" />
              <path fill="#FBBC05" d="M5.6 14.8c-.3-.8-.4-1.8-.4-2.8s.1-2 .4-2.8L1.9 6.3C.7 8.7 0 10.3 0 12s.7 3.3 1.9 5.7l3.7-2.9z" />
              <path fill="#34A853" d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3 0-5.5-2.4-6.4-5.2L1.9 16C3.7 19.7 7.5 23 12 23z" />
            </svg>
            Continue with Google
          </button>

          <button
            type="button"
            onClick={handleGitHubFirebaseLogin}
            disabled={loading}
            className="flex items-center justify-center gap-2.5 py-3 px-4 bg-zinc-900/90 hover:bg-zinc-800 border border-white/15 hover:border-white/30 rounded-xl text-xs font-bold text-zinc-200 hover:text-white transition-all backdrop-blur-md disabled:opacity-50 shadow-sm whitespace-nowrap"
          >
            <svg className="w-4 h-4 shrink-0 text-white" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
              />
            </svg>
            Continue with GitHub
          </button>
        </div>

        <div className="relative flex items-center justify-center mb-5">
          <div className="border-t border-white/10 w-full" />
          <span className="bg-zinc-950 px-3 text-[10px] uppercase font-bold text-zinc-400 shrink-0">
            or continue with email
          </span>
          <div className="border-t border-white/10 w-full" />
        </div>

        {adminChallenge ? (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/30 text-sky-200 text-xs flex items-start gap-2.5">
              <ShieldCheck size={16} className="text-sky-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-white">Admin Two-Factor Verification</div>
                <p className="text-zinc-300 mt-0.5">
                  Enter the 6-digit code sent to <strong>{adminChallenge.emailMasked}</strong>. Valid for 30 seconds.
                </p>
              </div>
            </div>

            <SixDigitOtpInput
              value={adminOtp}
              onChange={setAdminOtp}
              onRequestOtp={handleResendAdminOtp}
              onComplete={handleVerifyAdminOtp}
              initialExpiresAt={adminChallenge.expiresAt}
              initialSent={true}
              label="6-Digit Admin 2FA Code"
            />

            <button
              type="button"
              onClick={() => {
                setAdminChallenge(null);
                setAdminOtp('');
                setError('');
              }}
              className="w-full py-2.5 rounded-xl bg-zinc-900/80 hover:bg-zinc-800 border border-white/15 text-xs font-semibold text-zinc-300 cursor-pointer"
            >
              Back to Password Sign-In
            </button>
          </div>
        ) : (
        <>
        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-zinc-300 mb-1.5">Email Address</label>
            <div className="relative">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-4 py-3.5 pl-11 bg-zinc-900/90 border border-white/15 rounded-xl focus:ring-2 focus:ring-blue-500/50 focus:border-blue-400 text-white placeholder-zinc-500 backdrop-blur-md outline-none transition-all text-sm"
                placeholder="you@example.com"
                required
              />
              <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            </div>
          </div>

          <div>
            <div className="flex justify-between items-center mb-1.5">
              <label className="block text-xs font-bold uppercase tracking-wider text-zinc-300">Password</label>
              <Link href="/forgot-password" className="text-xs text-blue-400 hover:text-blue-300 font-semibold transition-colors">Forgot Password?</Link>
            </div>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-4 py-3.5 pl-11 pr-12 bg-zinc-900/90 border border-white/15 rounded-xl focus:ring-2 focus:ring-blue-500/50 focus:border-blue-400 text-white placeholder-zinc-500 backdrop-blur-md outline-none transition-all text-sm"
                placeholder="••••••••"
                required
              />
              <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white transition-colors p-1"
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3.5 bg-blue-600 hover:bg-blue-500 text-white border border-blue-400/30 rounded-xl font-bold text-sm transition-all duration-300 shadow-[0_4px_25px_rgba(37,99,235,0.4)] transform hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50 mt-2"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="mt-5 pt-4 border-t border-white/10 flex flex-col gap-3">
          {(process.env.NODE_ENV !== 'production' || process.env.NEXT_PUBLIC_ALLOW_DEMO_LOGIN === 'true') && (
            <button
              type="button"
              onClick={handleQuickDemoLogin}
              disabled={loading}
              className="w-full py-3 bg-zinc-900/80 hover:bg-zinc-800 border border-white/15 text-zinc-200 hover:text-white rounded-xl font-bold text-xs transition-all backdrop-blur-md flex items-center justify-center gap-2"
            >
              <Zap size={14} className="text-amber-400" /> Quick Demo (1-Click Login)
            </button>
          )}

          <div className="text-center text-xs text-zinc-400">
            Don&apos;t have an account?{' '}
            <Link href="/register" className="text-blue-400 hover:text-blue-300 font-bold transition-colors">
              Create Account
            </Link>
          </div>
        </div>
        </>
        )}
      </div>
      </main>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#0B1220] flex items-center justify-center text-white text-xs">Loading...</div>}>
      <LoginContent />
    </Suspense>
  );
}
