'use client';

import React, { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, CheckCircle2, KeyRound, Loader2, Mail, ShieldAlert, Sparkles } from 'lucide-react';
import { apiClient } from '@/lib/apiClient';
import { useAuth } from '@/providers/AuthProvider';

function InterviewerLoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get('token')?.trim() || '';
  const { completeInterviewerLogin, isAuthenticated, user } = useAuth();

  const attemptedTokenRef = useRef<string | null>(null);

  const [status, setStatus] = useState<'idle' | 'verifying' | 'success' | 'error'>(
    token ? 'verifying' : 'idle',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [requestLoading, setRequestLoading] = useState(false);
  const [requestMessage, setRequestMessage] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);

  useEffect(() => {
    if (isAuthenticated && user?.role === 'INTERVIEWER' && !token) {
      router.replace('/interviewer');
    }
  }, [isAuthenticated, user?.role, token, router]);

  useEffect(() => {
    if (!token || attemptedTokenRef.current === token) {
      return;
    }
    attemptedTokenRef.current = token;

    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setStatus('verifying');
        setErrorMessage(null);
      }
    });

    completeInterviewerLogin(token)
      .then(() => {
        if (cancelled) return;
        setStatus('success');
        router.replace('/interviewer');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const axiosErr = err as { response?: { data?: { error?: string } }; message?: string };
        const msg =
          axiosErr?.response?.data?.error ||
          axiosErr?.message ||
          'This one-click login link is invalid, expired, or has already been used.';
        setStatus('error');
        setErrorMessage(msg);
      });

    return () => {
      cancelled = true;
    };
  }, [token, completeInterviewerLogin, router]);

  const handleRequestLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setRequestError('Please enter a valid interviewer email address.');
      return;
    }

    setRequestLoading(true);
    setRequestError(null);
    setRequestMessage(null);

    try {
      const res = await apiClient.post(
        '/api/interviewer/auth/request-link',
        { email: trimmedEmail },
        { timeout: 20000 },
      );
      setRequestMessage(
        res.data?.message ||
          'If an authorized interviewer account exists for this email, a single-use login link has been sent.',
      );
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { error?: string } }; message?: string };
      setRequestError(
        axiosErr?.response?.data?.error ||
          axiosErr?.message ||
          'Unable to send one-click login link right now.',
      );
    } finally {
      setRequestLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-center items-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/90 p-6 sm:p-8 shadow-2xl">
        <div className="flex items-center justify-between mb-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-500/10 px-3 py-1 text-xs font-medium text-blue-300">
            <Sparkles className="h-3.5 w-3.5" />
            Interviewer Access
          </div>
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200 transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Standard Sign-In
          </Link>
        </div>

        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-white mb-2">
          One-Click Interviewer Login
        </h1>
        <p className="text-sm text-slate-400 mb-6">
          Sign in securely with a single-use, time-limited verification link issued for authorized interviewers.
        </p>

        {status === 'verifying' && (
          <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 p-5 flex flex-col items-center text-center gap-3">
            <Loader2 className="h-8 w-8 animate-spin text-blue-400" />
            <div>
              <p className="text-sm font-medium text-white">Verifying your one-click link...</p>
              <p className="text-xs text-slate-400 mt-1">
                Checking interviewer permissions and issuing your session.
              </p>
            </div>
          </div>
        )}

        {status === 'success' && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-5 flex flex-col items-center text-center gap-3">
            <CheckCircle2 className="h-8 w-8 text-emerald-400" />
            <div>
              <p className="text-sm font-medium text-white">Verified! Redirecting to Interviewer Dashboard...</p>
              <p className="text-xs text-slate-400 mt-1">Your secure session is active.</p>
            </div>
          </div>
        )}

        {status === 'error' && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 mb-6 flex items-start gap-3">
            <ShieldAlert className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="font-medium text-rose-200">Verification Failed</p>
              <p className="text-rose-300/90 text-xs mt-1">{errorMessage}</p>
            </div>
          </div>
        )}

        {(status === 'idle' || status === 'error') && (
          <form onSubmit={handleRequestLink} className="space-y-4">
            <div>
              <label htmlFor="interviewer-email" className="block text-xs font-medium text-slate-300 mb-1.5">
                Interviewer Email Address
              </label>
              <div className="relative">
                <Mail className="h-4 w-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="interviewer-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="interviewer@company.com"
                  autoComplete="email"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/70 pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
            </div>

            {requestError && (
              <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2">
                {requestError}
              </p>
            )}

            {requestMessage && (
              <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2">
                {requestMessage}
              </p>
            )}

            <button
              type="submit"
              disabled={requestLoading}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 disabled:cursor-not-allowed px-4 py-2.5 text-sm font-medium text-white transition-colors"
            >
              {requestLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Sending One-Click Link...
                </>
              ) : (
                <>
                  <KeyRound className="h-4 w-4" />
                  Send One-Click Login Link
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function InterviewerLoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-300">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      }
    >
      <InterviewerLoginContent />
    </Suspense>
  );
}
