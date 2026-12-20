'use client';

import React, { use, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  Unplug,
  AlertCircle,
} from 'lucide-react';

function GitHubIcon({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
      />
    </svg>
  );
}
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { apiClient } from '@/lib/apiClient';
import { signInWithGitHubFirebase } from '@/lib/firebase';
import { getRealtimeSocket, type RealtimeAdminEvent } from '@/lib/socketClient';
import { useToast } from '@/providers/ToastProvider';

interface GitHubAccountInfo {
  id: string;
  username: string;
  avatarUrl?: string | null;
  githubUserId: string;
  createdAt?: string;
}

function GitHubIntegrationInner({
  isSuccess,
  errorMsg,
}: {
  isSuccess: boolean;
  errorMsg?: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [account, setAccount] = useState<GitHubAccountInfo | null>(null);
  const [serverOAuthConfigured, setServerOAuthConfigured] = useState<boolean | null>(null);
  const [oauthLoading, setOauthLoading] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [patToken, setPatToken] = useState('');
  const [connectingPat, setConnectingPat] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(errorMsg || null);

  const loadAccount = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.get('/api/github/account', { timeout: 10000 });
      setAccount(res.data?.data || null);
      if (typeof res.data?.oauthConfigured === 'boolean') {
        setServerOAuthConfigured(res.data.oauthConfigured);
      }
    } catch {
      setAccount(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadAccount();
      if (isSuccess) {
        toast.showSuccess('GitHub Connected', 'Your GitHub account is connected and synced with AI Chat.');
      } else if (errorMsg) {
        toast.showError('GitHub Connection Failed', errorMsg);
      }
    });
  }, [loadAccount, isSuccess, errorMsg, toast]);

  useEffect(() => {
    const socket = getRealtimeSocket();
    if (!socket) return;
    const onRealtime = (evt: RealtimeAdminEvent) => {
      const data = evt?.data as { githubConnected?: boolean; username?: string } | undefined;
      if (typeof data?.githubConnected === 'boolean') {
        void loadAccount();
      }
    };
    socket.on('realtime:event', onRealtime);
    return () => {
      socket.off('realtime:event', onRealtime);
    };
  }, [loadAccount]);

  const handleOAuthConnect = async () => {
    setOauthLoading(true);
    setStatusError(null);
    try {
      // Skip wasted /api/github/connect round-trip when server OAuth App env vars are not set
      if (serverOAuthConfigured !== false) {
        const res = await apiClient.get('/api/github/connect', { timeout: 5000 });
        const url = res.data?.data?.url;
        if (url) {
          window.location.href = url;
          return;
        }
      }

      const oauthRes = await signInWithGitHubFirebase({ includeRepoScope: true });
      if (oauthRes?.githubAccessToken) {
        const tokenRes = await apiClient.post(
          '/api/github/connect-token',
          { token: oauthRes.githubAccessToken },
          { timeout: 15000 }
        );
        if (tokenRes.data?.success && tokenRes.data?.data) {
          setAccount(tokenRes.data.data);
          toast.showSuccess('GitHub Connected', `Connected as @${tokenRes.data.data.username}. AI Chat can now access your repositories.`);
          return;
        }
      }
      throw new Error('GitHub sign-in did not return an access token. You can also connect with a Personal Access Token below.');
    } catch (err: unknown) {
      const apiErr = err as {
        response?: { status?: number; data?: { error?: { message?: string } } };
        message?: string;
      };
      const backendMsg = apiErr?.response?.data?.error?.message || apiErr?.message || '';
      const isServerOAuthUnconfigured =
        apiErr?.response?.status === 503 || backendMsg.includes('GitHub OAuth App is not configured');

      if (isServerOAuthUnconfigured && serverOAuthConfigured !== false) {
        setServerOAuthConfigured(false);
        try {
          const oauthRes = await signInWithGitHubFirebase({ includeRepoScope: true });
          if (oauthRes?.githubAccessToken) {
            const tokenRes = await apiClient.post(
              '/api/github/connect-token',
              { token: oauthRes.githubAccessToken },
              { timeout: 15000 }
            );
            if (tokenRes.data?.success && tokenRes.data?.data) {
              setAccount(tokenRes.data.data);
              toast.showSuccess('GitHub Connected', `Connected as @${tokenRes.data.data.username}. AI Chat can now access your repositories.`);
              return;
            }
          }
          throw new Error('GitHub sign-in did not return an access token. You can also connect with a Personal Access Token below.');
        } catch (fbErr: unknown) {
          const fbMsg =
            (fbErr as { response?: { data?: { error?: { message?: string } } }; message?: string })?.response?.data?.error
              ?.message ||
            (fbErr as { message?: string })?.message ||
            'GitHub OAuth is unavailable. You can connect with a Personal Access Token below.';
          setStatusError(fbMsg);
          toast.showError('GitHub Connection Failed', fbMsg);
          return;
        }
      }

      const msg = backendMsg || 'GitHub OAuth is unavailable. You can connect with a Personal Access Token below.';
      setStatusError(msg);
      toast.showError('GitHub Connection Failed', msg);
    } finally {
      setOauthLoading(false);
    }
  };

  const handleTokenConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = patToken.trim();
    if (!cleaned || connectingPat) return;
    setConnectingPat(true);
    setStatusError(null);
    try {
      const res = await apiClient.post('/api/github/connect-token', { token: cleaned }, { timeout: 20000 });
      if (res.data?.success && res.data?.data) {
        setAccount(res.data.data);
        setPatToken('');
        toast.showSuccess('GitHub Connected', `Connected as @${res.data.data.username}`);
      }
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
      const msg = apiErr?.response?.data?.error?.message || 'Invalid GitHub Personal Access Token.';
      setStatusError(msg);
      toast.showError('Connection Failed', msg);
    } finally {
      setConnectingPat(false);
    }
  };

  const handleDisconnect = async () => {
    if (disconnecting) return;
    setDisconnecting(true);
    setStatusError(null);
    try {
      await apiClient.delete('/api/github/disconnect', { timeout: 15000 });
      setAccount(null);
      toast.showInfo('GitHub Disconnected', 'Your GitHub integration has been removed.');
    } catch {
      toast.showError('Disconnect Failed', 'Could not disconnect GitHub.');
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] p-4 sm:p-8 flex items-center justify-center">
      <div className="w-full max-w-xl rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-6 sm:p-8 space-y-6 shadow-xl">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-zinc-900 text-white dark:bg-white/10 border border-[var(--border-default)] flex items-center justify-center shrink-0">
              <GitHubIcon className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold">GitHub Integration</h1>
              <p className="text-xs text-[var(--text-muted)]">
                Connect GitHub to import, browse, and analyze repositories in real time.
              </p>
            </div>
          </div>
          <Link
            href="/settings"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[var(--border-default)] text-xs font-medium hover:bg-[var(--bg-hover)]"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Settings
          </Link>
        </div>

        {isSuccess && (
          <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>GitHub account linked successfully!</span>
          </div>
        )}

        {statusError && (
          <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{statusError}</span>
          </div>
        )}

        {loading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
            <Loader2 className="w-4 h-4 animate-spin" /> Checking GitHub connection...
          </div>
        ) : account ? (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {account.avatarUrl ? (
                  <img
                    src={account.avatarUrl}
                    alt={account.username}
                    className="w-10 h-10 rounded-full object-cover border border-[var(--border-default)]"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-full bg-zinc-900 text-white dark:bg-white/10 flex items-center justify-center">
                    <GitHubIcon className="w-5 h-5" />
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-sm font-bold truncate">@{account.username}</div>
                  <div className="text-[11px] text-emerald-500 font-medium">Connected &amp; Active</div>
                </div>
              </div>
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => void handleDisconnect()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {disconnecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Unplug className="w-3.5 h-3.5" />}
                Disconnect
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => router.push('/github')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" /> Import &amp; Analyze Repositories
              </button>
              <Link
                href="/workspace"
                className="px-4 py-2 rounded-xl border border-[var(--border-default)] text-xs font-semibold hover:bg-[var(--bg-hover)]"
              >
                Open Workspace
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            <button
              type="button"
              disabled={oauthLoading}
              onClick={() => void handleOAuthConnect()}
              className="w-full py-2.5 px-4 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {oauthLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <GitHubIcon className="w-4 h-4" />}
              Connect with GitHub OAuth
            </button>

            <div className="relative flex items-center py-1">
              <div className="flex-grow border-t border-[var(--border-default)]" />
              <span className="px-3 text-[11px] text-[var(--text-muted)]">or connect with Personal Access Token</span>
              <div className="flex-grow border-t border-[var(--border-default)]" />
            </div>

            <form onSubmit={handleTokenConnect} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
                  GitHub Personal Access Token (repo scope)
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    value={patToken}
                    onChange={(e) => setPatToken(e.target.value)}
                    placeholder="ghp_... or github_pat_..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={connectingPat || !patToken.trim()}
                className="w-full py-2 px-4 rounded-xl border border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {connectingPat && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Verify &amp; Connect Token
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}

export default function GitHubSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ success?: string; error?: string }>;
}) {
  const unwrapped = use(searchParams);
  return (
    <ProtectedRoute>
      <GitHubIntegrationInner isSuccess={unwrapped.success === 'true'} errorMsg={unwrapped.error} />
    </ProtectedRoute>
  );
}
