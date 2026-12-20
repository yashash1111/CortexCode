'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Loader2,
  LogOut,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { ProtectedRoute } from '@/features/auth/ProtectedRoute';
import { apiClient } from '@/lib/apiClient';
import { useAuth } from '@/providers/AuthProvider';

interface InterviewerDashboardData {
  interviewer: {
    id: string;
    name: string;
    email: string;
    role: string;
    avatarUrl?: string | null;
  } | null;
  metrics: {
    totalSessions: number;
    activeSessions: number;
    completedSessions: number;
    totalAssessments: number;
  };
  recentSessions: Array<{
    id: string;
    title: string | null;
    role: string;
    experienceLevel: string;
    difficulty: string;
    interviewType: string;
    status: string;
    questionsAsked: number;
    questionLimit: number;
    durationMinutes: number;
    createdAt: string;
    user: {
      id: string;
      name: string;
      email: string;
    };
  }>;
}

function InterviewerDashboardInner() {
  const { user, logout } = useAuth();
  const [data, setData] = useState<InterviewerDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        setLoading(true);
        setError(null);
      }
    });

    apiClient
      .get('/api/interviewer/dashboard', { timeout: 20000 })
      .then((res: { data: InterviewerDashboardData }) => {
        if (!cancelled) {
          setData(res.data);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          const axiosErr = err as { response?: { data?: { error?: string } }; message?: string };
          setError(
            axiosErr?.response?.data?.error ||
              axiosErr?.message ||
              'You do not have permission to view the Interviewer Dashboard.',
          );
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center justify-center gap-3 px-4">
        <Loader2 className="h-8 w-8 animate-spin text-blue-400" />
        <p className="text-sm text-slate-400">Loading Interviewer Dashboard...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center px-4">
        <div className="max-w-md w-full rounded-2xl border border-rose-500/30 bg-slate-900 p-6 text-center space-y-4">
          <AlertTriangle className="h-10 w-10 text-rose-400 mx-auto" />
          <h1 className="text-lg font-semibold text-white">Interviewer Access Required</h1>
          <p className="text-sm text-slate-400">
            {error || 'Your account does not have interviewer permissions.'}
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
            <Link
              href="/interviewer/login"
              className="rounded-xl bg-blue-600 hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white transition-colors"
            >
              Interviewer Sign-In
            </Link>
            <Link
              href="/dashboard"
              className="rounded-xl border border-slate-700 hover:bg-slate-800 px-4 py-2 text-sm font-medium text-slate-200 transition-colors"
            >
              Go to Workspace
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const metrics = data.metrics;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/70 backdrop-blur sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center">
              <ShieldCheck className="h-5 w-5 text-blue-400" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-semibold text-white">
                CortexCode Interviewer Dashboard
              </h1>
              <p className="text-xs text-slate-400">
                Signed in as {data.interviewer?.name || user?.name} ({data.interviewer?.email || user?.email})
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => logout()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-200 transition-colors"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs font-medium mb-2">
              <span>Total Interviews</span>
              <Users className="h-4 w-4 text-blue-400" />
            </div>
            <p className="text-2xl font-bold text-white">{metrics.totalSessions}</p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs font-medium mb-2">
              <span>Active / In Progress</span>
              <Activity className="h-4 w-4 text-amber-400" />
            </div>
            <p className="text-2xl font-bold text-white">{metrics.activeSessions}</p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs font-medium mb-2">
              <span>Completed</span>
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            </div>
            <p className="text-2xl font-bold text-white">{metrics.completedSessions}</p>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
            <div className="flex items-center justify-between text-slate-400 text-xs font-medium mb-2">
              <span>Assessment Submissions</span>
              <ClipboardCheck className="h-4 w-4 text-purple-400" />
            </div>
            <p className="text-2xl font-bold text-white">{metrics.totalAssessments}</p>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-slate-900/80 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
            <h2 className="text-sm sm:text-base font-semibold text-white">Recent Candidate Interview Sessions</h2>
            <span className="text-xs text-slate-400">{data.recentSessions.length} shown</span>
          </div>

          {data.recentSessions.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-400">
              No candidate interview sessions recorded yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-950/60 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-5 py-3 font-medium">Candidate</th>
                    <th className="px-5 py-3 font-medium">Target Role</th>
                    <th className="px-5 py-3 font-medium">Type & Difficulty</th>
                    <th className="px-5 py-3 font-medium">Progress</th>
                    <th className="px-5 py-3 font-medium">Status</th>
                    <th className="px-5 py-3 font-medium">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {data.recentSessions.map((session) => (
                    <tr key={session.id} className="hover:bg-slate-800/40 transition-colors">
                      <td className="px-5 py-3.5">
                        <p className="font-medium text-white">{session.user?.name || 'Candidate'}</p>
                        <p className="text-xs text-slate-400">{session.user?.email}</p>
                      </td>
                      <td className="px-5 py-3.5">
                        <p className="text-slate-200">{session.role}</p>
                        <p className="text-xs text-slate-400">{session.experienceLevel}</p>
                      </td>
                      <td className="px-5 py-3.5 text-slate-300">
                        {session.interviewType} • {session.difficulty}
                      </td>
                      <td className="px-5 py-3.5 text-slate-300">
                        {session.questionsAsked}/{session.questionLimit} Qs
                      </td>
                      <td className="px-5 py-3.5">
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-0.5 text-xs font-medium text-slate-200">
                          <Clock className="h-3 w-3 text-blue-400" />
                          {session.status}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-xs text-slate-400 whitespace-nowrap">
                        {new Date(session.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

export default function InterviewerDashboardPage() {
  return (
    <ProtectedRoute>
      <InterviewerDashboardInner />
    </ProtectedRoute>
  );
}
