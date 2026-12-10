'use client';

import React from 'react';
import {
  Award,
  CheckCircle2,
  AlertTriangle,
  BookOpen,
  Compass,
  ArrowLeft,
  Sparkles,
  Info,
  Rocket,
} from 'lucide-react';
import type { MockInterviewReportData, MockInterviewSession } from './interview.types';

export function InterviewReport({
  session,
  report,
  onBack,
  onStartNext,
}: {
  session: MockInterviewSession;
  report: MockInterviewReportData;
  onBack: () => void;
  onStartNext?: (preset: { role: string; interviewType: string; difficulty: string }) => void;
}) {
  const nextRec = report.detailedResults?.recommendedNextInterview;
  const disclaimer =
    report.detailedResults?.disclaimer ||
    'AI-generated evaluation based on your live interview transcript and responses.';

  const scoreItems = [
    { label: 'Technical Knowledge', val: report.technicalScore ?? report.overallScore, color: 'from-[#2563EB] to-[#38BDF8]' },
    { label: 'Communication', val: report.communicationScore ?? report.overallScore, color: 'from-emerald-500 to-teal-400' },
    { label: 'Problem Solving', val: report.problemSolvingScore ?? report.overallScore, color: 'from-[#0EA5E9] to-cyan-400' },
  ];

  return (
    <div className="max-w-4xl mx-auto space-y-5 pb-10 animate-auth-card">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Mock Interviews
        </button>

        <span className="text-xs text-[var(--text-muted)]">
          {session.role} · {session.interviewType} · {session.difficulty}
        </span>
      </div>

      {/* Overall Score & Summary */}
      <div className="relative overflow-hidden p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-lg">
        <div className="absolute -top-20 -right-20 w-56 h-56 rounded-full bg-[#2563EB]/10 blur-3xl pointer-events-none" />
        <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[var(--border-default)]">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-white shadow-lg shadow-[#2563EB]/25">
              <Award className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-[var(--text-primary)]">Interview Evaluation Report</h2>
              <p className="text-xs text-[var(--text-muted)]">{session.title || session.role}</p>
            </div>
          </div>

          <div className="text-left sm:text-right">
            <div className="text-3xl font-black text-[#38BDF8]">{Math.round(report.overallScore)}/100</div>
            <div className="text-[11px] text-[var(--text-muted)]">Overall Performance Score</div>
          </div>
        </div>

        <p className="mt-4 text-sm text-[var(--text-secondary)] leading-relaxed">{report.summary}</p>

        {/* Sub-scores */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 mt-5">
          {scoreItems.map((item) => (
            <div key={item.label} className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[var(--text-muted)]">{item.label}</span>
                <span className="text-sm font-bold text-[var(--text-primary)]">{Math.round(item.val)}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-[var(--bg-card)] overflow-hidden">
                <div
                  className={`h-full rounded-full bg-gradient-to-r ${item.color}`}
                  style={{ width: `${Math.min(100, Math.round(item.val))}%` }}
                />
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 p-3 rounded-xl bg-[#2563EB]/10 border border-[#2563EB]/25 flex items-start gap-2 text-[11px] text-[var(--text-secondary)]">
          <Info className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />
          <span>{disclaimer}</span>
        </div>
      </div>

      {/* Strong & Weak Areas */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
          <h3 className="text-sm font-bold text-[var(--text-primary)] mb-3 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-500" />
            Strong Areas
          </h3>
          <ul className="space-y-2 text-xs text-[var(--text-secondary)]">
            {report.strengths.map((s, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="text-emerald-500 font-bold">•</span>
                <span>{s}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
          <h3 className="text-sm font-bold text-[var(--text-primary)] mb-3 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500" />
            Areas for Improvement
          </h3>
          <ul className="space-y-2 text-xs text-[var(--text-secondary)]">
            {report.weaknesses.map((w, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="text-amber-500 font-bold">•</span>
                <span>{w}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Recommendations */}
      <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
        <h3 className="text-sm font-bold text-[var(--text-primary)] mb-3 flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#38BDF8]" />
          Actionable Recommendations
        </h3>
        <ul className="space-y-2 text-xs text-[var(--text-secondary)]">
          {report.recommendations.map((rec, i) => (
            <li key={i} className="flex items-start gap-2">
              <span className="text-[#38BDF8] font-bold">→</span>
              <span>{rec}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Learning Roadmap */}
      {report.learningRoadmap && report.learningRoadmap.length > 0 && (
        <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
          <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#2563EB]" />
            Personalized Learning Roadmap
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {report.learningRoadmap.map((phase, idx) => (
              <div key={idx} className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-2">
                <div className="text-xs font-bold text-[#38BDF8]">{phase.phase}</div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">{phase.focus}</div>
                <ul className="space-y-1 text-[11px] text-[var(--text-muted)]">
                  {phase.actionItems.map((item, j) => (
                    <li key={j}>• {item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recommended Next Mock Interview */}
      {nextRec && onStartNext && (
        <div className="p-5 rounded-2xl bg-gradient-to-r from-[#2563EB]/10 to-[#38BDF8]/10 border border-[#2563EB]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-bold text-[#38BDF8] flex items-center gap-1.5">
              <Compass className="w-4 h-4" />
              Recommended Next Mock Interview
            </div>
            <div className="text-sm font-bold text-[var(--text-primary)]">
              {nextRec.role} · {nextRec.interviewType} ({nextRec.difficulty})
            </div>
            <p className="text-xs text-[var(--text-muted)]">{nextRec.reason}</p>
          </div>
          <button
            type="button"
            onClick={() =>
              onStartNext({
                role: nextRec.role,
                interviewType: nextRec.interviewType,
                difficulty: nextRec.difficulty,
              })
            }
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] hover:from-[#1D4ED8] hover:to-[#0284C7] text-white text-xs font-semibold shadow-md shrink-0 cursor-pointer"
          >
            <Rocket className="w-4 h-4" />
            Configure Next Round
          </button>
        </div>
      )}
    </div>
  );
}
