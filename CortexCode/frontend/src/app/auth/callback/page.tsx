'use client';

import { useEffect, useState, Suspense } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Code2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useAuth } from '@/providers/AuthProvider';
import { checkFirebaseRedirectResult } from '@/lib/firebase';

function CallbackContent() {
  const router = useRouter();
  const { loginWithFirebase } = useAuth();
  const [status, setStatus] = useState('Completing OAuth sign-in...');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let redirectTimer: number | null = null;

    const handleOAuthCallback = async () => {
      try {
        setStatus('Verifying OAuth credentials...');
        const redirectResult = await checkFirebaseRedirectResult();

        if (!redirectResult?.token) {
          if (!cancelled) {
            setError('No verified OAuth session was returned. Please sign in again.');
            setStatus('Authentication incomplete.');
          }
          return;
        }

        await loginWithFirebase(redirectResult.token);

        if (!cancelled) {
          setStatus('Authentication successful! Redirecting to your workspace...');
          redirectTimer = window.setTimeout(() => {
            router.push('/workspace');
          }, 500);
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'OAuth authentication failed. Please try signing in again.';
        setError(message);
        setStatus('Authentication failed.');
      }
    };

    handleOAuthCallback();

    return () => {
      cancelled = true;
      if (redirectTimer !== null) {
        window.clearTimeout(redirectTimer);
      }
    };
  }, [loginWithFirebase, router]);

  return (
    <div className="min-h-screen bg-zinc-950 text-white flex flex-col items-center justify-center p-6 font-sans">
      <div className="p-8 rounded-3xl bg-zinc-900 border border-purple-500/30 text-center max-w-md w-full shadow-[0_0_50px_rgba(168,85,247,0.3)] animate-fade-in-up">
        <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-blue-600 via-purple-600 to-pink-500 p-[1px] shadow-lg mx-auto mb-4">
          <div className="w-full h-full bg-black/80 rounded-[15px] flex items-center justify-center">
            {error ? (
              <AlertCircle size={24} className="text-red-400" />
            ) : (
              <Code2 size={24} className="text-purple-300 animate-spin" />
            )}
          </div>
        </div>
        <h2 className="text-xl font-bold mb-2">OAuth Sign-In</h2>
        <p className={`text-xs font-medium mb-6 ${error ? 'text-red-300' : 'text-purple-300'}`}>
          {status}
        </p>

        {error ? (
          <div className="space-y-4">
            <div className="text-xs text-red-300 bg-red-500/10 p-3 rounded-xl border border-red-500/20">
              {error}
            </div>
            <Link
              href="/login"
              className="inline-flex items-center justify-center w-full py-2.5 px-4 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold transition-colors"
            >
              Return to Login
            </Link>
          </div>
        ) : (
          <div className="flex items-center justify-center gap-2 text-xs text-green-400 font-bold bg-green-500/10 p-3 rounded-xl border border-green-500/20">
            <CheckCircle2 size={16} /> Verifying Firebase ID Token
          </div>
        )}
      </div>
    </div>
  );
}

export default function AuthCallbackPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-zinc-950 text-white flex items-center justify-center">
          <Code2 size={32} className="text-purple-400 animate-spin" />
        </div>
      }
    >
      <CallbackContent />
    </Suspense>
  );
}

