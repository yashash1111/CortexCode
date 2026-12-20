'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  GitBranch,
  RefreshCw,
  Settings,
  ArrowRight,
  FolderGit2,
  Network,
  GitPullRequest,
  MessageSquare,
  Play,
  Trash2,
  Send,
  Loader2,
  Plus,
} from 'lucide-react';
import { DashboardShell } from '@/components/layout/DashboardShell';
import { GitHubLogo } from '@/components/GitHubLogo';
import { getErrorMessage } from '@/lib/errorUtils';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '@/components/layout/StateCards';
import { apiClient } from '@/lib/apiClient';
import { useAuth } from '@/providers/AuthProvider';
import { RepoGraphViewer, type GraphFile, type GraphEdge } from '@/features/github/RepoGraphViewer';
import { PRReviewerTab } from '@/features/pr-review/PRReviewerTab';

interface WorkspaceOption {
  id: string;
  name: string;
}

interface RepoItem {
  id: string;
  name: string;
  fullName: string;
  description?: string | null;
  language?: string | null;
  defaultBranch: string;
  private: boolean;
  stars: number;
  chunkCount: number;
  fileCount: number;
  lastAnalyzedAt?: string | null;
  latestJob?: { id: string; status: string; progress: number; error?: string | null } | null;
}

interface AvailableGitHubRepo {
  githubId: string;
  name: string;
  fullName: string;
  owner: string;
  description?: string | null;
  private: boolean;
  language?: string | null;
  defaultBranch: string;
  stars: number;
  forks: number;
  updatedAt?: string | null;
  githubUrl: string;
  connected: boolean;
  repositoryId?: string | null;
  indexedFileCount: number;
  chunkCount: number;
  lastAnalyzedAt?: string | null;
}

export default function GitHubPage() {
  const { user, loading: authLoading } = useAuth();
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [account, setAccount] = useState<{ username: string } | null>(null);
  const [repos, setRepos] = useState<RepoItem[]>([]);
  const [availableRepos, setAvailableRepos] = useState<AvailableGitHubRepo[]>([]);
  const [availableReposError, setAvailableReposError] = useState<string | null>(null);
  const [availableReposLoading, setAvailableReposLoading] = useState(false);
  const [repoSearch, setRepoSearch] = useState('');
  const [repoVisibility, setRepoVisibility] = useState<'all' | 'public' | 'private'>('all');
  const [repoSort, setRepoSort] = useState<'updated' | 'stars' | 'name'>('updated');
  const [connectingFullName, setConnectingFullName] = useState<string | null>(null);
  const [selectedRepoId, setSelectedRepoId] = useState('');

  const [activeTab, setActiveTab] = useState<'repos' | 'graph' | 'pr'>('repos');
  const [repoUrlInput, setRepoUrlInput] = useState('');
  const [branchInput, setBranchInput] = useState('');
  const [connecting, setConnecting] = useState(false);

  const [qaQuestion, setQaQuestion] = useState('');
  const [qaLoading, setQaLoading] = useState(false);
  const [qaResult, setQaResult] = useState<{
    answer: string;
    sources: Array<{
      id: string;
      filePath: string;
      symbolName?: string | null;
      startLine: number;
      endLine: number;
      content: string;
      score: number;
    }>;
    usage?: { provider?: string; model?: string; totalTokens?: number; latencyMs?: number };
  } | null>(null);
  const [selectedSource, setSelectedSource] = useState<{
    id?: string;
    filePath: string;
    symbolName?: string | null;
    startLine: number;
    endLine: number;
    content: string;
    score: number;
  } | null>(null);

  const [graphData, setGraphData] = useState<{
    files: GraphFile[];
    edges: GraphEdge[];
  }>({ files: [], edges: [] });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyRepoId, setBusyRepoId] = useState<string | null>(null);
  const workspaceIdRef = useRef(workspaceId);
  const selectedRepoIdRef = useRef(selectedRepoId);

  useEffect(() => {
    workspaceIdRef.current = workspaceId;
  }, [workspaceId]);

  useEffect(() => {
    selectedRepoIdRef.current = selectedRepoId;
  }, [selectedRepoId]);

  const loadAvailableRepos = useCallback(async () => {
    setAvailableReposLoading(true);
    setAvailableReposError(null);
    try {
      const res = await apiClient.get('/api/github-intel/available-repos', { timeout: 20_000 });
      const list: AvailableGitHubRepo[] = Array.isArray(res.data?.data) ? res.data.data : [];
      setAvailableRepos(list);
    } catch (err: unknown) {
      setAvailableReposError(getErrorMessage(err, 'Failed to fetch accessible repositories from GitHub.'));
      setAvailableRepos([]);
    } finally {
      setAvailableReposLoading(false);
    }
  }, []);

  const loadAll = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    setError(null);
    try {
      const [wsRes, accRes, repoRes] = await Promise.all([
        apiClient.get('/api/workspaces'),
        apiClient.get('/api/github/account').catch(() => ({ data: { data: null } })),
        apiClient.get('/api/github-intel/repos'),
      ]);
      const wsList: WorkspaceOption[] = Array.isArray(wsRes.data?.data) ? wsRes.data.data : [];
      setWorkspaces(wsList);
      const currentWs = workspaceIdRef.current;
      const activeWs = currentWs || wsList[0]?.id || '';
      if (activeWs && !currentWs) setWorkspaceId(activeWs);
      const ghAcc = accRes.data?.data || null;
      setAccount(ghAcc);

      // Load all connected repositories for this user so none are hidden by workspace mismatch
      const repoList: RepoItem[] = Array.isArray(repoRes.data?.data) ? repoRes.data.data : [];
      setRepos(repoList);
      if (repoList.length > 0 && !selectedRepoIdRef.current) {
        setSelectedRepoId(repoList[0].id);
      }

      if (ghAcc) {
        void loadAvailableRepos();
      } else {
        setAvailableRepos([]);
        setAvailableReposError(null);
      }
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to load GitHub intelligence'));
    } finally {
      if (!opts?.silent) setLoading(false);
    }
  }, [loadAvailableRepos]);

  useEffect(() => {
    queueMicrotask(() => {
      if (!authLoading && user) {
        void loadAll();
      } else if (!authLoading) {
        setLoading(false);
      }
    });
  }, [authLoading, user, loadAll]);

  const activeJobRepo = repos.find(
    (r) => r.latestJob?.status === 'queued' || r.latestJob?.status === 'processing'
  );
  const activeJobId = activeJobRepo?.latestJob?.id || '';
  const activeJobRepoId = activeJobRepo?.id || '';

  useEffect(() => {
    if (!activeJobId || !activeJobRepoId) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const controller = new AbortController();

    const poll = async () => {
      if (cancelled) return;
      try {
        const res = await apiClient.get(`/api/jobs/${activeJobId}`, {
          signal: controller.signal,
          timeout: 15_000,
        });
        if (cancelled) return;
        const job = res.data?.data;
        if (job) {
          setRepos((prev) =>
            prev.map((r) => (r.id === activeJobRepoId ? { ...r, latestJob: job } : r))
          );
          if (job.status === 'completed' || job.status === 'failed') {
            void loadAll({ silent: true });
            return;
          }
        }
      } catch {
        // ignore transient poll glitch; retry on next tick unless cancelled
      }
      if (!cancelled) {
        timer = setTimeout(() => {
          void poll();
        }, 2000);
      }
    };

    timer = setTimeout(() => {
      void poll();
    }, 1500);

    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [activeJobId, activeJobRepoId, loadAll]);

  useEffect(() => {
    if (activeTab !== 'graph' || !selectedRepoId) return;
    const controller = new AbortController();
    apiClient
      .get(`/api/github-intel/repos/${selectedRepoId}/graph`, { signal: controller.signal })
      .then((res) => setGraphData(res.data?.data || { files: [], edges: [] }))
      .catch((err) => {
        if (err?.code === 'ERR_CANCELED') return;
        setGraphData({ files: [], edges: [] });
      });
    return () => controller.abort();
  }, [activeTab, selectedRepoId]);

  const handleConnectAndIndexFromList = async (ghRepo: AvailableGitHubRepo) => {
    setError(null);
    setConnectingFullName(ghRepo.fullName);
    try {
      const res = await apiClient.post('/api/github-intel/repos/connect', {
        workspaceId: workspaceId || undefined,
        fullName: ghRepo.fullName,
        branch: ghRepo.defaultBranch,
      });
      const created = res.data?.data as RepoItem | undefined;
      if (created?.id) {
        setSelectedRepoId(created.id);
        await apiClient.post(`/api/github-intel/repos/${created.id}/index`, {
          branch: created.defaultBranch || ghRepo.defaultBranch,
          syncGitHub: true,
        });
      }
      await loadAll();
    } catch (err: unknown) {
      setError(getErrorMessage(err, `Failed to connect ${ghRepo.fullName}`));
    } finally {
      setConnectingFullName(null);
    }
  };

  const filteredAvailableRepos = availableRepos
    .filter((r) => {
      if (repoVisibility === 'public' && r.private) return false;
      if (repoVisibility === 'private' && !r.private) return false;
      if (repoSearch.trim()) {
        const q = repoSearch.trim().toLowerCase();
        return (
          r.fullName.toLowerCase().includes(q) ||
          (r.description || '').toLowerCase().includes(q) ||
          (r.language || '').toLowerCase().includes(q)
        );
      }
      return true;
    })
    .sort((a, b) => {
      if (repoSort === 'stars') return b.stars - a.stars;
      if (repoSort === 'name') return a.fullName.localeCompare(b.fullName);
      return new Date(b.updatedAt || 0).getTime() - new Date(a.updatedAt || 0).getTime();
    });

  const handleConnectRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repoUrlInput.trim() || !workspaceId) return;
    setError(null);
    setConnecting(true);
    try {
      const res = await apiClient.post('/api/github-intel/repos/connect', {
        workspaceId,
        repoUrl: repoUrlInput.trim(),
        branch: branchInput.trim() || undefined,
      });
      const created = res.data?.data;
      setRepoUrlInput('');
      setBranchInput('');
      if (created?.id) setSelectedRepoId(created.id);
      await loadAll();
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to connect repository'));
    } finally {
      setConnecting(false);
    }
  };

  const handleStartIndex = async (repo: RepoItem) => {
    if (busyRepoId === repo.id) return;
    setError(null);
    setBusyRepoId(repo.id);
    try {
      await apiClient.post(`/api/github-intel/repos/${repo.id}/index`, {
        branch: repo.defaultBranch,
        syncGitHub: true,
      });
      await loadAll({ silent: true });
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to start repository indexing'));
    } finally {
      setBusyRepoId(null);
    }
  };

  const handleRemoveRepo = async (repoId: string) => {
    if (busyRepoId === repoId) return;
    setBusyRepoId(repoId);
    try {
      await apiClient.delete(`/api/github-intel/repos/${repoId}`);
      if (selectedRepoId === repoId) setSelectedRepoId('');
      await loadAll({ silent: true });
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Failed to remove repository'));
    } finally {
      setBusyRepoId(null);
    }
  };

  const handleAskCodebase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qaQuestion.trim() || !selectedRepoId) return;
    setQaLoading(true);
    setError(null);
    try {
      const res = await apiClient.post(
        `/api/github-intel/repos/${selectedRepoId}/qa`,
        { question: qaQuestion.trim(), topK: 6 },
        { timeout: 60_000 }
      );
      const data = res.data?.data;
      setQaResult(data);
      setSelectedSource(data?.sources?.[0] || null);
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Codebase Q&A failed'));
    } finally {
      setQaLoading(false);
    }
  };

  return (
    <DashboardShell
      title="GitHub Code Intelligence & PR Reviewer"
      subtitle="Tree-sitter code indexing, dependency graph, architectural Q&A, and automated PR reviews"
      actions={
        <div className="flex items-center gap-2">
          {workspaces.length > 0 && (
            <select
              value={workspaceId}
              onChange={(e) => setWorkspaceId(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-100"
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name}
                </option>
              ))}
            </select>
          )}
          <Link
            href="/settings/github"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200"
          >
            <GitHubLogo className="w-3.5 h-3.5" />
            OAuth
          </Link>
          {user && (
            <button
              onClick={() => void loadAll()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      }
    >
      {authLoading || loading ? (
        <LoadingState label="Loading GitHub intelligence workspace..." />
      ) : !user ? (
        <EmptyState
          icon={GitBranch}
          title="Sign in to use GitHub Code Intelligence"
          description="Connect repositories, inspect dependency graphs, ask codebase questions, and review Pull Requests."
          action={
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold"
            >
              Sign In <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          }
        />
      ) : (
        <div className="space-y-6">
          <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 px-4 py-3 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 text-xs">
              <GitHubLogo className="w-4 h-4 text-zinc-200" />
              <span className="text-zinc-200 font-medium">
                {account ? `GitHub OAuth: @${account.username}` : 'Public Repos Enabled (Connect GitHub OAuth for Private Repos)'}
              </span>
              <StatusBadge status={account ? 'connected' : 'ok'} />
            </div>
            <Link href="/settings/github" className="text-xs text-blue-400 hover:underline">
              {account ? 'Manage OAuth' : 'Connect OAuth →'}
            </Link>
          </div>

          {error && <ErrorState message={error} onRetry={loadAll} />}

          <div className="flex items-center gap-1 border-b border-zinc-800/80 pb-2">
            <button
              type="button"
              onClick={() => setActiveTab('repos')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                activeTab === 'repos' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              Repositories & Q&A ({repos.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('graph')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                activeTab === 'graph' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              Dependency Graph
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('pr')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                activeTab === 'pr' ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <GitPullRequest className="w-3.5 h-3.5" />
              AI PR Reviewer
            </button>
          </div>

          {activeTab === 'repos' && (
            <div className="space-y-6">
              <form
                onSubmit={handleConnectRepo}
                className="rounded-xl border border-zinc-800/80 bg-zinc-900/40 p-4 flex flex-col sm:flex-row gap-3"
              >
                <input
                  type="text"
                  value={repoUrlInput}
                  onChange={(e) => setRepoUrlInput(e.target.value)}
                  placeholder="GitHub URL or owner/repo (e.g. https://github.com/vercel/swr)"
                  className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-zinc-600"
                />
                <input
                  type="text"
                  value={branchInput}
                  onChange={(e) => setBranchInput(e.target.value)}
                  placeholder="Branch (optional)"
                  className="sm:w-36 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-zinc-600"
                />
                <button
                  type="submit"
                  disabled={connecting || !repoUrlInput.trim() || !workspaceId}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold disabled:opacity-50"
                >
                  {connecting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  Connect Repo
                </button>
              </form>

              {repos.length === 0 ? (
                <EmptyState
                  icon={FolderGit2}
                  title="No repositories indexed yet"
                  description={
                    account
                      ? 'Select any repository from your GitHub account below to connect and index it with Tree-sitter.'
                      : 'Enter a public GitHub URL above or connect GitHub OAuth to discover and index your repositories.'
                  }
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {repos.map((r) => {
                    const isSelected = selectedRepoId === r.id;
                    const jobStatus = r.latestJob?.status;
                    const progress = r.latestJob?.progress ?? (r.chunkCount > 0 ? 100 : 0);
                    return (
                      <div
                        key={r.id}
                        onClick={() => setSelectedRepoId(r.id)}
                        className={`rounded-xl border p-4 cursor-pointer transition-colors ${
                          isSelected
                            ? 'border-blue-500/50 bg-blue-500/5'
                            : 'border-zinc-800/80 bg-zinc-900/30 hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2 mb-2">
                          <div>
                            <div className="text-sm font-semibold text-zinc-100">{r.fullName}</div>
                            <div className="text-[11px] text-zinc-500">
                              Branch: <code className="text-zinc-300">{r.defaultBranch}</code> • {r.language || 'Code'} • {r.fileCount} files • {r.chunkCount} chunks
                            </div>
                          </div>
                          {jobStatus && <StatusBadge status={jobStatus} />}
                        </div>

                        {(jobStatus === 'queued' || jobStatus === 'processing') && (
                          <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden my-2">
                            <div className="h-full bg-blue-500 transition-all" style={{ width: `${progress}%` }} />
                          </div>
                        )}

                        <div className="flex items-center justify-end gap-2 mt-3">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleStartIndex(r);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-100"
                          >
                            <Play className="w-3 h-3" />
                            {r.chunkCount > 0 ? 'Re-index' : 'Start Indexing'}
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveRepo(r.id);
                            }}
                            className="p-1.5 rounded-md border border-zinc-800 hover:bg-red-500/20 text-zinc-400 hover:text-red-300"
                            title="Remove repository"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {selectedRepoId && (
                <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/30 p-4 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-zinc-100">Codebase Architectural Q&A</h3>
                    <span className="text-[11px] text-zinc-500">
                      Hybrid pgvector + keyword search + Dependency Graph
                    </span>
                  </div>

                  <form onSubmit={handleAskCodebase} className="flex gap-2">
                    <input
                      type="text"
                      value={qaQuestion}
                      onChange={(e) => setQaQuestion(e.target.value)}
                      placeholder="e.g. Where is JWT validation implemented? Which files call this function?"
                      className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-zinc-600"
                    />
                    <button
                      type="submit"
                      disabled={qaLoading || !qaQuestion.trim()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-xs font-semibold disabled:opacity-50"
                    >
                      {qaLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      Ask
                    </button>
                  </form>

                  {qaResult && (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2">
                      <div className="lg:col-span-7 rounded-lg border border-zinc-800 bg-zinc-950/70 p-4 space-y-3">
                        <div className="text-xs leading-relaxed text-zinc-200 whitespace-pre-wrap">
                          {qaResult.answer}
                        </div>
                        {qaResult.sources.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-zinc-800">
                            {qaResult.sources.map((s) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => setSelectedSource(s)}
                                className={`px-2 py-0.5 rounded text-[11px] font-mono border ${
                                  selectedSource?.id === s.id
                                    ? 'bg-blue-500/20 border-blue-500/40 text-blue-300'
                                    : 'bg-zinc-900 border-zinc-800 text-zinc-300'
                                }`}
                              >
                                {s.filePath}:{s.startLine}-{s.endLine}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                      <div className="lg:col-span-5 rounded-lg border border-zinc-800 bg-zinc-950 p-3 overflow-auto max-h-80">
                        {selectedSource ? (
                          <>
                            <div className="text-[11px] font-mono text-blue-400 mb-2">
                              {selectedSource.filePath} (Lines {selectedSource.startLine}-{selectedSource.endLine})
                              {selectedSource.symbolName ? ` • ${selectedSource.symbolName}` : ''}
                            </div>
                            <pre className="text-[11px] font-mono text-zinc-300 whitespace-pre-wrap">
                              {selectedSource.content}
                            </pre>
                          </>
                        ) : (
                          <div className="text-xs text-zinc-500">Click a file reference to inspect source code.</div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'repos' && account && (
            <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/30 p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    Your GitHub Repositories (@{account.username})
                  </h3>
                  <p className="text-xs text-zinc-400">
                    {availableReposLoading
                      ? 'Discovering public, private, and organization repositories...'
                      : `${availableRepos.length} accessible repositories discovered from GitHub.`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadAvailableRepos()}
                  disabled={availableReposLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-200 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${availableReposLoading ? 'animate-spin' : ''}`} />
                  Refresh from GitHub
                </button>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={repoSearch}
                  onChange={(e) => setRepoSearch(e.target.value)}
                  placeholder="Search repositories by name, description, or language..."
                  className="flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-zinc-600"
                />
                <select
                  value={repoVisibility}
                  onChange={(e) => setRepoVisibility(e.target.value as 'all' | 'public' | 'private')}
                  className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-200"
                >
                  <option value="all">All Visibility</option>
                  <option value="public">Public</option>
                  <option value="private">Private</option>
                </select>
                <select
                  value={repoSort}
                  onChange={(e) => setRepoSort(e.target.value as 'updated' | 'stars' | 'name')}
                  className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-200"
                >
                  <option value="updated">Recently Updated</option>
                  <option value="stars">Most Stars</option>
                  <option value="name">Name (A-Z)</option>
                </select>
              </div>

              {availableReposError ? (
                <ErrorState message={availableReposError} onRetry={() => void loadAvailableRepos()} />
              ) : availableReposLoading && availableRepos.length === 0 ? (
                <LoadingState label="Fetching your real repositories from GitHub..." />
              ) : filteredAvailableRepos.length === 0 ? (
                <div className="text-xs text-zinc-500 py-4 text-center">
                  No matching repositories found for your current filters.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-[420px] overflow-y-auto pr-1">
                  {filteredAvailableRepos.map((ghRepo) => {
                    const isBusy = connectingFullName === ghRepo.fullName;
                    return (
                      <div
                        key={ghRepo.githubId}
                        className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5 flex flex-col justify-between gap-2"
                      >
                        <div className="space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <a
                              href={ghRepo.githubUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="text-xs font-semibold text-blue-400 hover:underline truncate"
                            >
                              {ghRepo.fullName}
                            </a>
                            <span className="text-[10px] px-2 py-0.5 rounded-full border border-zinc-700 text-zinc-300 shrink-0">
                              {ghRepo.private ? 'Private' : 'Public'}
                            </span>
                          </div>
                          {ghRepo.description && (
                            <p className="text-[11px] text-zinc-400 line-clamp-2">{ghRepo.description}</p>
                          )}
                          <div className="text-[11px] text-zinc-500 flex items-center gap-2 flex-wrap">
                            <span>{ghRepo.language || 'Code'}</span>
                            <span>•</span>
                            <span>{ghRepo.defaultBranch}</span>
                            <span>•</span>
                            <span>★ {ghRepo.stars}</span>
                            {ghRepo.updatedAt && (
                              <>
                                <span>•</span>
                                <span>{new Date(ghRepo.updatedAt).toLocaleDateString()}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-2 pt-1">
                          {ghRepo.connected && ghRepo.repositoryId ? (
                            <button
                              type="button"
                              onClick={() => setSelectedRepoId(ghRepo.repositoryId!)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-medium"
                            >
                              Connected ({ghRepo.indexedFileCount} files)
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleConnectAndIndexFromList(ghRepo)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-100 hover:bg-white text-zinc-950 text-[11px] font-semibold disabled:opacity-50"
                            >
                              {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
                              Connect & Index
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'graph' && (() => {
            const activeRepo = repos.find((r) => r.id === selectedRepoId) || repos[0];
            return (
              <RepoGraphViewer
                files={graphData.files}
                edges={graphData.edges}
                repoFullName={activeRepo?.fullName}
                defaultBranch={activeRepo?.defaultBranch || 'main'}
              />
            );
          })()}

          {activeTab === 'pr' && workspaceId && (
            <PRReviewerTab
              workspaceId={workspaceId}
              repos={repos.map((r) => ({ id: r.id, fullName: r.fullName }))}
              selectedRepoId={selectedRepoId}
            />
          )}
        </div>
      )}
    </DashboardShell>
  );
}
