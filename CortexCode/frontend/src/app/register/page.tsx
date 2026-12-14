'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import axios from 'axios';
import { Eye, EyeOff, ArrowLeft, Code2, User, Mail, Lock, GitBranch, Sparkles, ShieldCheck, Check, CheckCircle2, AlertCircle } from 'lucide-react';
import BackgroundVideo from '@/components/BackgroundVideo';
import { signInWithGoogleFirebase, signInWithGitHubFirebase, checkFirebaseRedirectResult } from '@/lib/firebase';
import { getApiUrl } from '@/lib/apiConfig';
import { apiClient } from '@/lib/apiClient';
import { useEffect } from 'react';

import { useAuth } from '@/providers/AuthProvider';

export default function RegisterPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [selectedRole, setSelectedRole] = useState<'fullstack' | 'security' | 'ai'>('fullstack');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const { user, loading: authLoading, register, setUserProfile } = useAuth();

  useEffect(() => {
    if (!authLoading && user) {
      router.replace('/workspace');
    }
  }, [authLoading, user, router]);

  useEffect(() => {
    let active = true;
    checkFirebaseRedirectResult().then(async (res) => {
      if (!active || !res?.user?.email) return;
      const userEmail = res.user.email;
      const userName = res.user.displayName || userEmail.split('@')[0];
      setUserProfile({ name: userName, email: userEmail });
      try {
        try {
          await apiClient.post('/api/auth/register', {
            name: userName,
            email: userEmail,
            password: 'FirebaseOAuthSecret123!',
          });
        } catch {
          await apiClient.post('/api/auth/login', {
            email: userEmail,
            password: 'FirebaseOAuthSecret123!',
          });
        }
      } catch { /* ignore fallback */ }
      localStorage.setItem('cortexcode_start_new_chat', '1');
      router.replace('/workspace');
    });
    return () => { active = false; };
  }, [router, setUserProfile]);

  const getPasswordStrength = () => {
    const checks = {
      hasLength: password.length >= 8,
      hasMixedCase: /[A-Z]/.test(password) && /[a-z]/.test(password),
      hasNumber: /\d/.test(password),
      hasSymbol: /[^A-Za-z0-9]/.test(password),
    };
    const level = Object.values(checks).filter(Boolean).length;

    if (!password) {
      return { level: 0, label: 'Empty', bar: 'bg-white/10', text: 'text-[#64748B]', badge: 'bg-white/5 border-white/10 text-[#94A3B8]', checks };
    }
    if (level <= 1) {
      return { level: 1, label: 'Weak', bar: 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.45)]', text: 'text-rose-400', badge: 'bg-rose-500/10 border-rose-500/30 text-rose-300', checks };
    }
    if (level === 2) {
      return { level: 2, label: 'Fair', bar: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.4)]', text: 'text-amber-400', badge: 'bg-amber-500/10 border-amber-500/30 text-amber-300', checks };
    }
    if (level === 3) {
      return { level: 3, label: 'Good', bar: 'bg-[#38BDF8] shadow-[0_0_8px_rgba(56,189,248,0.45)]', text: 'text-[#38BDF8]', badge: 'bg-[#2563EB]/15 border-[#38BDF8]/35 text-[#38BDF8]', checks };
    }
    return { level: 4, label: 'Strong', bar: 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.5)]', text: 'text-emerald-400', badge: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300', checks };
  };

  const strength = getPasswordStrength();
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && password !== confirmPassword;

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (password.length < 8) {
      setError('Password must be at least 8 characters long');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setLoading(true);

    try {
      await register(name, email, password);

      // Save prefilled credentials for smooth login redirect
      sessionStorage.setItem('registered_credentials', JSON.stringify({ email, password }));

      router.push('/login');
    } catch (err: unknown) {
      const apiErr = err as {
        response?: { data?: { error?: string | { message?: string; issues?: Array<{ message?: string }> } } };
        message?: string;
      };
      let msg = 'Registration failed. Please try again.';
      if (apiErr.response?.data?.error) {
        const errData = apiErr.response.data.error;
        if (typeof errData === 'string') {
          msg = errData;
        } else if (typeof errData.message === 'string') {
          msg = errData.message;
        } else if (Array.isArray(errData.issues)) {
          msg = errData.issues.map((i) => i.message).join('. ');
        }
      } else if (apiErr.message) {
        msg = apiErr.message;
      }
      
      if (typeof msg === 'string' && (msg.startsWith('[') || msg.startsWith('{'))) {
        try {
          const parsed = JSON.parse(msg);
          if (Array.isArray(parsed)) {
            msg = parsed.map((i: { message?: string } | string) => (typeof i === 'string' ? i : i.message || '')).join('. ');
          } else if (parsed.message) {
            msg = parsed.message;
          }
        } catch { /* ignore */ }
      }

      msg = String(msg).replace(/^\[|\]$|^\{|\}$/g, '').trim();
      if (/Can't reach database server|prisma\.|ECONNREFUSED|connect\s+ETIMEDOUT/i.test(msg)) {
        msg = 'Authentication database is currently unavailable. Please verify your database connection or try Google/GitHub sign-in.';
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
      const { user } = oauthRes;
      if (!user || !user.email) {
        throw new Error('Google Sign-In popup did not return a valid email address.');
      }
      const userEmail = user.email;
      const userName = user.displayName || userEmail.split('@')[0];

      setUserProfile({ name: userName, email: userEmail });

      try {
        try {
          await apiClient.post('/api/auth/register', {
            name: userName,
            email: userEmail,
            password: 'FirebaseOAuthSecret123!'
          });
        } catch {
          await apiClient.post('/api/auth/login', {
            email: userEmail,
            password: 'FirebaseOAuthSecret123!'
          });
        }
      } catch { /* ignore fallback */ }

      localStorage.setItem('cortexcode_start_new_chat', '1');
      router.replace('/workspace');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google registration was cancelled.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleGitHubOAuth = async () => {
    setLoading(true);
    setError('');
    try {
      const oauthRes = await signInWithGitHubFirebase();
      if (!oauthRes) return;
      const { user } = oauthRes;
      if (!user || !user.email) {
        throw new Error('GitHub Sign-In popup did not return a valid email address.');
      }
      const userEmail = user.email;
      const userName = user.displayName || userEmail.split('@')[0];

      setUserProfile({ name: userName, email: userEmail });

      try {
        try {
          await apiClient.post('/api/auth/register', {
            name: userName,
            email: userEmail,
            password: 'FirebaseOAuthSecret123!'
          });
        } catch {
          await apiClient.post('/api/auth/login', {
            email: userEmail,
            password: 'FirebaseOAuthSecret123!'
          });
        }
      } catch { /* ignore fallback */ }

      localStorage.setItem('cortexcode_start_new_chat', '1');
      router.replace('/workspace');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'GitHub registration was cancelled.';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-between relative p-4 sm:p-5 text-white font-sans overflow-x-hidden">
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

      <main className="z-10 w-full flex flex-col items-center my-auto py-3">
        {/* Brand Header */}
        <div className="flex flex-col items-center mb-4 text-center animate-auth-brand">
          <div className="flex items-center justify-center gap-3 mb-1.5">
            <img src="/logo.jpg" alt="CortexCode" className="w-9 h-9 rounded-xl border border-white/20 shadow-md object-cover shrink-0" />
            <h1 className="text-3xl font-black leading-none tracking-tight text-white drop-shadow-[0_2px_12px_rgba(11,18,32,0.85)]">
              CortexCode
            </h1>
          </div>
          <p className="text-[11px] font-bold text-white uppercase tracking-widest drop-shadow-[0_2px_8px_rgba(11,18,32,0.9)]">Create developer account</p>
        </div>

        {/* Glass Register Card */}
        <div className="w-full max-w-lg bg-[var(--bg-card)]/95 backdrop-blur-2xl border border-[var(--border-default)] rounded-3xl p-6 shadow-[var(--shadow-lg)] z-10 animate-auth-card">

        <div className="text-center mb-4">
          <h2 className="text-xl font-black text-[var(--text-primary)] mb-0.5">Developer Profile Setup</h2>
          <p className="text-[var(--text-muted)] text-xs font-medium">Join engineers building with context-aware AI</p>
        </div>

        {/* Developer Role Selector */}
        <div className="mb-4">
          <label className="block text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-1.5">Primary Focus</label>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setSelectedRole('fullstack')}
              className={`p-2 rounded-xl border text-xs font-bold transition-all flex flex-col items-center gap-1 ${
                selectedRole === 'fullstack'
                  ? 'bg-blue-600/25 border-blue-500/60 text-blue-200 shadow-md'
                  : 'bg-zinc-900/80 border-white/12 text-zinc-400 hover:text-white hover:border-white/25'
              }`}
            >
              <Code2 size={15} />
              Fullstack
            </button>

            <button
              type="button"
              onClick={() => setSelectedRole('security')}
              className={`p-2 rounded-xl border text-xs font-bold transition-all flex flex-col items-center gap-1 ${
                selectedRole === 'security'
                  ? 'bg-blue-600/25 border-blue-500/60 text-blue-200 shadow-md'
                  : 'bg-zinc-900/80 border-white/12 text-zinc-400 hover:text-white hover:border-white/25'
              }`}
            >
              <ShieldCheck size={15} />
              Security
            </button>

            <button
              type="button"
              onClick={() => setSelectedRole('ai')}
              className={`p-2 rounded-xl border text-xs font-bold transition-all flex flex-col items-center gap-1 ${
                selectedRole === 'ai'
                  ? 'bg-blue-600/25 border-blue-500/60 text-blue-200 shadow-md'
                  : 'bg-zinc-900/80 border-white/12 text-zinc-400 hover:text-white hover:border-white/25'
              }`}
            >
              <Sparkles size={15} />
              AI Architect
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 bg-red-950/70 border border-red-500/40 text-red-200 rounded-xl text-xs backdrop-blur-md font-medium break-words overflow-hidden">
            {error}
          </div>
        )}

        {/* OAuth */}
        <div className="grid grid-cols-2 gap-3 mb-4">
          <button type="button" onClick={handleGoogleOAuth} disabled={loading}
            className="flex items-center justify-center gap-2.5 py-2.5 px-4 bg-zinc-900/90 hover:bg-zinc-800 border border-white/15 hover:border-white/30 rounded-xl text-xs font-bold text-zinc-200 hover:text-white transition-all backdrop-blur-md disabled:opacity-50 shadow-sm">
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
              <path fill="#EA4335" d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.5 1 3.7 3.6 1.9 7.3l3.7 2.9C6.5 7.4 9 5 12 5z" />
              <path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.6h6.5c-.3 1.5-1.1 2.8-2.4 3.7l3.7 2.9c2.2-2 3.7-5 3.7-8.9z" />
              <path fill="#FBBC05" d="M5.6 14.8c-.3-.8-.4-1.8-.4-2.8s.1-2 .4-2.8L1.9 6.3C.7 8.7 0 10.3 0 12s.7 3.3 1.9 5.7l3.7-2.9z" />
              <path fill="#34A853" d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3 0-5.5-2.4-6.4-5.2L1.9 16C3.7 19.7 7.5 23 12 23z" />
            </svg>
            Google
          </button>
          <button type="button" onClick={handleGitHubOAuth} disabled={loading}
            className="flex items-center justify-center gap-2.5 py-2.5 px-4 bg-zinc-900/90 hover:bg-zinc-800 border border-white/15 hover:border-white/30 rounded-xl text-xs font-bold text-zinc-200 hover:text-white transition-all backdrop-blur-md disabled:opacity-50 shadow-sm">
            <GitBranch size={16} className="text-zinc-300 shrink-0" /> GitHub
          </button>
        </div>

        <div className="relative flex items-center justify-center mb-4">
          <div className="border-t border-white/10 w-full" />
          <span className="bg-[var(--bg-card)] px-3 text-[10px] uppercase font-bold text-zinc-400 shrink-0">or continue with credentials</span>
          <div className="border-t border-white/10 w-full" />
        </div>

        <form onSubmit={handleRegister} className="space-y-2.5">
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-zinc-300 mb-1">Full Name</label>
            <div className="relative">
              <input type="text" value={name} onChange={(e) => setName(e.target.value)}
                className="w-full px-4 py-2 pl-11 bg-zinc-900/90 border border-white/15 rounded-xl focus:ring-2 focus:ring-blue-500/50 focus:border-blue-400 text-white placeholder-zinc-500 backdrop-blur-md outline-none transition-all text-sm"
                placeholder="Your full name" required />
              <User size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-zinc-300 mb-1">Email Address</label>
            <div className="relative">
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                className="w-full px-4 py-2 pl-11 bg-zinc-900/90 border border-white/15 rounded-xl focus:ring-2 focus:ring-blue-500/50 focus:border-blue-400 text-white placeholder-zinc-500 backdrop-blur-md outline-none transition-all text-sm"
                placeholder="you@example.com" required />
              <Mail size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            </div>
          </div>

          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-xs font-bold uppercase tracking-wider text-zinc-300">Password</label>
              <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold transition-all duration-300 ${strength.badge}`}>
                {strength.label}
              </span>
            </div>
            <div className="relative">
              <input type={showPassword ? 'text' : 'password'} value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-4 py-2 pl-11 pr-12 bg-zinc-900/90 border border-white/15 rounded-xl focus:ring-2 focus:ring-blue-500/50 focus:border-blue-400 text-white placeholder-zinc-500 backdrop-blur-md outline-none transition-all text-sm"
                placeholder="••••••••" required minLength={8} />
              <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
              <button type="button" onClick={() => setShowPassword(!showPassword)}
                aria-label="Toggle password visibility"
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white transition-colors p-1">
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>

            {password.length > 0 && (
              <div className="mt-2 space-y-1.5 animate-auth-card">
                <div className="grid grid-cols-4 gap-1.5">
                  {[1, 2, 3, 4].map((seg) => (
                    <div
                      key={seg}
                      className={`h-1 rounded-full transition-all duration-300 ${
                        strength.level >= seg ? strength.bar : 'bg-white/10'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { ok: strength.checks.hasLength, label: '8+ chars' },
                    { ok: strength.checks.hasMixedCase, label: 'Upper & lower' },
                    { ok: strength.checks.hasNumber, label: 'Number' },
                    { ok: strength.checks.hasSymbol, label: 'Symbol' },
                  ].map((rule) => (
                    <span
                      key={rule.label}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-all duration-200 ${
                        rule.ok
                          ? 'bg-[#2563EB]/15 border-[#38BDF8]/35 text-[#38BDF8]'
                          : 'bg-white/5 border-white/10 text-zinc-400'
                      }`}
                    >
                      <Check size={10} className={rule.ok ? 'opacity-100' : 'opacity-30'} />
                      {rule.label}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div>
            <div className="flex justify-between items-center mb-1">
              <label className="block text-xs font-bold uppercase tracking-wider text-zinc-300">Re-enter Password</label>
              {passwordsMatch && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-400">
                  <CheckCircle2 size={11} /> Passwords match
                </span>
              )}
              {passwordsMismatch && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-400">
                  <AlertCircle size={11} /> Passwords do not match
                </span>
              )}
            </div>
            <div className="relative">
              <input type={showConfirmPassword ? 'text' : 'password'} value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={`w-full px-4 py-2 pl-11 pr-12 bg-zinc-900/90 border rounded-xl focus:ring-2 text-white placeholder-zinc-500 backdrop-blur-md outline-none transition-all text-sm ${
                  passwordsMismatch
                    ? 'border-rose-500/60 focus:ring-rose-500/40 focus:border-rose-400'
                    : passwordsMatch
                    ? 'border-emerald-500/50 focus:ring-emerald-500/35 focus:border-emerald-400'
                    : 'border-white/15 focus:ring-blue-500/50 focus:border-blue-400'
                }`}
                placeholder="••••••••" required minLength={8} />
              <Lock size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" />
              <button type="button" onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                aria-label="Toggle confirm password visibility"
                className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white transition-colors p-1">
                {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <button type="submit" disabled={loading}
            className="w-full py-2.5 bg-blue-600 hover:bg-blue-500 text-white border border-blue-400/30 rounded-xl font-bold text-sm transition-all duration-300 shadow-[0_4px_25px_rgba(37,99,235,0.4)] transform hover:scale-[1.01] active:scale-[0.99] disabled:opacity-50 mt-2">
            {loading ? 'Creating Account...' : 'Create Account'}
          </button>
        </form>

        <div className="mt-4 pt-3 border-t border-white/10 text-center text-xs text-zinc-400">
          Already have an account?{' '}
          <Link href="/login" className="text-blue-400 hover:text-blue-300 font-bold transition-colors">Sign In</Link>
        </div>
      </div>
      </main>
    </div>
  );
}
