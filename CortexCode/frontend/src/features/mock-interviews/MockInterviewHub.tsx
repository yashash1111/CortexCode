'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  Plus,
  History,
  PlayCircle,
  FileBarChart2,
  Loader2,
  Sparkles,
  Trash2,
  Search,
  Award,
  CheckCircle2,
  Clock,
  Cpu,
  Layers,
  Code2,
  AlertCircle,
} from 'lucide-react';
import { InterviewSetup } from './InterviewSetup';
import { InterviewWorkbench } from './InterviewWorkbench';
import { InterviewReport } from './InterviewReport';
import { useToast } from '@/providers/ToastProvider';
import {
  createInterviewSession,
  deleteInterviewSession,
  getInterviewReport,
  getInterviewSession,
  listInterviewSessions,
  resumeInterviewSession,
  startInterviewSession,
} from './interview.api';
import type {
  CreateInterviewPayload,
  MockInterviewReportData,
  MockInterviewSession,
} from './interview.types';

type HubView = 'hub' | 'setup' | 'workbench' | 'report';
type FilterMode = 'all' | 'in_progress' | 'completed';

const QUICK_TRACKS = [
  {
    title: 'Frontend & React',
    role: 'Frontend Developer',
    interviewType: 'Frontend',
    difficulty: 'Intermediate',
    desc: 'State management, rendering performance, TypeScript & UI architecture',
    icon: Code2,
  },
  {
    title: 'System Design',
    role: 'Backend Developer',
    interviewType: 'System Design',
    difficulty: 'Advanced',
    desc: 'Distributed caching, queues, database sharding & high availability',
    icon: Layers,
  },
  {
    title: 'DSA & Problem Solving',
    role: 'Software Engineer',
    interviewType: 'DSA and Problem Solving',
    difficulty: 'Intermediate',
    desc: 'Graphs, dynamic programming, complexity trade-offs & live coding',
    icon: Cpu,
  },
];

export default function MockInterviewHub() {
  const toast = useToast();
  const [view, setView] = useState<HubView>('hub');
  const [sessions, setSessions] = useState<MockInterviewSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [activeSession, setActiveSession] = useState<MockInterviewSession | null>(null);
  const [activeReport, setActiveReport] = useState<MockInterviewReportData | null>(null);
  const [preset, setPreset] = useState<{ role?: string; interviewType?: string; difficulty?: string } | undefined>();
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const loadSessions = async () => {
    setStatusError(null);
    try {
      const list = await listInterviewSessions();
      setSessions(list);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load interview sessions.';
      setStatusError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    queueMicrotask(() => {
      void loadSessions();
    });
  }, []);

  const stats = useMemo(() => {
    const completed = sessions.filter((s) => s.status === 'completed');
    const inProgress = sessions.filter((s) => s.status !== 'completed');
    const scores = completed
      .map((s) => s.report?.overallScore)
      .filter((v): v is number => typeof v === 'number');
    const avgScore = scores.length
      ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
      : null;

    return {
      total: sessions.length,
      completed: completed.length,
      inProgress: inProgress.length,
      avgScore,
    };
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      if (filterMode === 'completed' && s.status !== 'completed') return false;
      if (filterMode === 'in_progress' && s.status === 'completed') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const hay = `${s.title || ''} ${s.role} ${s.interviewType} ${s.difficulty}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [sessions, filterMode, searchQuery]);

  const handleStartInterview = async (payload: CreateInterviewPayload) => {
    setCreating(true);
    setStatusError(null);
    try {
      const created = await createInterviewSession(payload);
      const started = await startInterviewSession(created.id);
      setActiveSession(started);
      setView('workbench');
      await loadSessions();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to start interview session.';
      setStatusError(message);
    } finally {
      setCreating(false);
    }
  };

  const handleResume = async (sessionId: string) => {
    setStatusError(null);
    try {
      const resumed = await resumeInterviewSession(sessionId);
      setActiveSession(resumed);
      setView('workbench');
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : 'Unable to resume session.');
    }
  };

  const handleViewReport = async (sessionId: string) => {
    setStatusError(null);
    try {
      const [sess, rep] = await Promise.all([
        getInterviewSession(sessionId),
        getInterviewReport(sessionId),
      ]);
      setActiveSession(sess);
      setActiveReport(rep.report);
      setView('report');
    } catch (err: unknown) {
      setStatusError(err instanceof Error ? err.message : 'Report unavailable.');
    }
  };

  const handleDelete = async (sessionId: string) => {
    await deleteInterviewSession(sessionId);
    await loadSessions();
  };

  if (view === 'workbench' && activeSession) {
    return (
      <InterviewWorkbench
        initialSession={activeSession}
        onBack={() => {
          setView('hub');
          loadSessions();
        }}
        onCompleted={(sess, rep) => {
          setActiveSession(sess);
          setActiveReport(rep);
          setView('report');
          loadSessions();
        }}
      />
    );
  }

  if (view === 'report' && activeSession && activeReport) {
    return (
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar">
        <InterviewReport
          session={activeSession}
          report={activeReport}
          onBack={() => {
            setView('hub');
            loadSessions();
          }}
          onStartNext={(rec) => {
            setPreset(rec);
            setView('setup');
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar">
      <div className="max-w-5xl mx-auto space-y-6 animate-auth-card">
        {/* Hero Header */}
        <div className="relative overflow-hidden flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-lg">
          <div className="absolute -top-20 -right-20 w-60 h-60 rounded-full bg-[#2563EB]/10 blur-3xl pointer-events-none" />
          <div className="relative flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-white shadow-lg shadow-[#2563EB]/25 shrink-0">
              <Briefcase className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-lg sm:text-xl font-bold text-[var(--text-primary)] tracking-tight">
                  AI Mock Interview Studio
                </h1>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-500 text-[11px] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Live Gemini AI
                </span>
              </div>
              <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-0.5">
                Real-time adaptive technical, DSA, system design, and behavioral interviews with instant scoring
              </p>
            </div>
          </div>

          <div className="relative flex items-center gap-2.5 shrink-0">
            {view === 'setup' ? (
              <button
                type="button"
                onClick={() => setView('hub')}
                className="px-4 py-2.5 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-secondary)] transition-colors cursor-pointer"
              >
                Back to Overview
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setPreset(undefined);
                  setView('setup');
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] hover:from-[#1D4ED8] hover:to-[#0284C7] text-white text-xs font-semibold shadow-md shadow-[#2563EB]/20 transition-all cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>New Mock Interview</span>
              </button>
            )}
          </div>
        </div>

        {statusError && (
          <div className="flex items-center gap-2.5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{statusError}</span>
          </div>
        )}

        {view === 'setup' ? (
          <InterviewSetup
            onStartInterview={handleStartInterview}
            isSubmitting={creating}
            initialPreset={preset}
          />
        ) : (
          <>
            {/* KPI Stats */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              {[
                {
                  label: 'Total Interviews',
                  value: String(stats.total),
                  sub: 'Saved locally & synced',
                  icon: Briefcase,
                  color: 'text-[#38BDF8] bg-[#38BDF8]/10 border-[#38BDF8]/20',
                },
                {
                  label: 'Completed',
                  value: String(stats.completed),
                  sub: 'Full AI reports ready',
                  icon: CheckCircle2,
                  color: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20',
                },
                {
                  label: 'Average Score',
                  value: stats.avgScore !== null ? `${stats.avgScore}%` : '—',
                  sub: 'Across evaluated rounds',
                  icon: Award,
                  color: 'text-[#2563EB] bg-[#2563EB]/10 border-[#2563EB]/20',
                },
                {
                  label: 'In Progress',
                  value: String(stats.inProgress),
                  sub: 'Ready to resume anytime',
                  icon: Clock,
                  color: 'text-amber-500 bg-amber-500/10 border-amber-500/20',
                },
              ].map((stat) => {
                const Icon = stat.icon;
                return (
                  <div
                    key={stat.label}
                    className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] hover:border-[#2563EB]/40 transition-all"
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-medium text-[var(--text-muted)]">{stat.label}</span>
                      <div className={`w-7 h-7 rounded-lg border flex items-center justify-center ${stat.color}`}>
                        <Icon className="w-3.5 h-3.5" />
                      </div>
                    </div>
                    <div className="text-2xl font-bold text-[var(--text-primary)]">{stat.value}</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{stat.sub}</div>
                  </div>
                );
              })}
            </div>

            {/* Quick Start Tracks */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#38BDF8]" />
                  Quick-Start Interview Tracks
                </h2>
                <span className="text-[11px] text-[var(--text-muted)]">1-click pre-configured AI sessions</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                {QUICK_TRACKS.map((track) => {
                  const Icon = track.icon;
                  return (
                    <button
                      key={track.title}
                      type="button"
                      onClick={() => {
                        setPreset({
                          role: track.role,
                          interviewType: track.interviewType,
                          difficulty: track.difficulty,
                        });
                        setView('setup');
                      }}
                      className="group text-left p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] hover:border-[#2563EB]/60 hover:-translate-y-0.5 transition-all cursor-pointer shadow-sm"
                    >
                      <div className="flex items-center justify-between mb-2.5">
                        <div className="w-9 h-9 rounded-xl bg-[#2563EB]/10 border border-[#2563EB]/25 flex items-center justify-center text-[#38BDF8] group-hover:scale-105 transition-transform">
                          <Icon className="w-4 h-4" />
                        </div>
                        <span className="px-2 py-0.5 rounded-full bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[10px] font-semibold text-[var(--text-muted)]">
                          {track.difficulty}
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-[var(--text-primary)] group-hover:text-[#38BDF8] transition-colors">
                        {track.title}
                      </h3>
                      <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">{track.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Session History */}
            <div className="space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <History className="w-4 h-4 text-[#2563EB]" />
                  Recent Interview Sessions
                </h2>

                <div className="flex items-center gap-2 flex-wrap">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter sessions..."
                      className="pl-8 pr-3 py-1.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none focus:border-[#2563EB]"
                    />
                  </div>
                  <div className="flex items-center p-0.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                    {(['all', 'in_progress', 'completed'] as FilterMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setFilterMode(mode)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                          filterMode === mode
                            ? 'bg-[#2563EB] text-white shadow-sm'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {mode === 'all' ? 'All' : mode === 'in_progress' ? 'Active' : 'Completed'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {loading ? (
                <div className="flex items-center justify-center py-12 text-xs text-[var(--text-muted)] gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" />
                  Loading your mock interviews...
                </div>
              ) : filteredSessions.length === 0 ? (
                <div className="p-8 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] text-center space-y-3">
                  <p className="text-sm font-semibold text-[var(--text-primary)]">
                    {sessions.length === 0 ? 'No mock interviews yet' : 'No matching interviews found'}
                  </p>
                  <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
                    {sessions.length === 0
                      ? 'Start an adaptive AI mock interview tailored to your target role, experience level, and preferred tech stack.'
                      : 'Try clearing your search filter or launch a new mock interview.'}
                  </p>
                  {sessions.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setView('setup')}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] text-white text-xs font-semibold cursor-pointer shadow-md"
                    >
                      <Plus className="w-4 h-4" />
                      Configure First Interview
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {filteredSessions.map((s) => (
                    <div
                      key={s.id}
                      className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] hover:border-[#2563EB]/50 transition-all flex flex-col justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="text-sm font-bold text-[var(--text-primary)] truncate">
                            {s.title || s.role}
                          </span>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold border shrink-0 ${
                              s.status === 'completed'
                                ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/25'
                                : 'bg-[#2563EB]/10 text-[#38BDF8] border-[#2563EB]/30'
                            }`}
                          >
                            {s.status === 'completed'
                              ? `Completed${s.report?.overallScore ? ` · ${Math.round(s.report.overallScore)}%` : ''}`
                              : 'In Progress'}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--text-muted)]">
                          {s.interviewType} · {s.difficulty} · {s.questionsAsked}/{s.questionLimit} questions
                        </p>
                      </div>

                      <div className="flex items-center justify-between pt-2.5 border-t border-[var(--border-default)] text-xs">
                        <span className="text-[11px] text-[var(--text-muted)]">
                          {new Date(s.createdAt).toLocaleDateString()}
                        </span>
                        <div className="flex items-center gap-2">
                          {s.status !== 'completed' ? (
                            <button
                              type="button"
                              onClick={() => handleResume(s.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold transition-colors cursor-pointer"
                            >
                              <PlayCircle className="w-3.5 h-3.5" />
                              Resume
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleViewReport(s.id)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-primary)] font-semibold transition-colors cursor-pointer"
                            >
                              <FileBarChart2 className="w-3.5 h-3.5 text-[#38BDF8]" />
                              View Report
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDelete(s.id)}
                            title="Delete session"
                            className="p-1.5 rounded-xl bg-[var(--bg-secondary)] hover:bg-rose-500/10 border border-[var(--border-default)] hover:border-rose-500/30 text-[var(--text-muted)] hover:text-rose-500 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
