'use client';

import React from 'react';
import { CheckCircle2, Layers, Gauge, Sparkles, TrendingUp } from 'lucide-react';
import type { MockInterviewSession } from './interview.types';

export function InterviewProgress({ session }: { session: MockInterviewSession }) {
  const asked = Math.min(session.questionsAsked || 0, session.questionLimit || 10);
  const pct = session.questionLimit > 0 ? Math.round((asked / session.questionLimit) * 100) : 0;
  const topics = Array.from(
    new Set(
      (session.messages || [])
        .map((m) => m.topic)
        .filter((t): t is string => Boolean(t && t.trim()))
    )
  );

  const evals = session.evaluations || [];
  const liveAvg = evals.length
    ? Math.round(
        evals.reduce(
          (acc, e) =>
            acc + (e.correctnessScore + e.communicationScore + e.problemSolvingScore) / 3,
          0
        ) / evals.length
      )
    : null;

  return (
    <div className="space-y-4 text-xs">
      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
        <div className="flex items-center justify-between mb-2">
          <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
            <Gauge className="w-3.5 h-3.5 text-[#38BDF8]" />
            Interview Progress
          </span>
          <span className="font-mono text-[#38BDF8] font-bold">
            {asked}/{session.questionLimit}
          </span>
        </div>
        <div className="w-full h-2 rounded-full bg-[var(--bg-secondary)] overflow-hidden">
          <div
            className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#38BDF8] transition-all duration-500"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="mt-2.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
          <span>
            Difficulty:{' '}
            <strong className="text-[var(--text-primary)]">
              {session.currentDifficulty || session.difficulty}
            </strong>
          </span>
          <span>{pct}%</span>
        </div>
      </div>

      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
        <div className="flex items-center justify-between mb-1.5">
          <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
            <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
            Live AI Evaluation
          </span>
          <span className="font-mono font-bold text-emerald-500">
            {liveAvg !== null ? `${liveAvg}/100` : 'Pending'}
          </span>
        </div>
        <p className="text-[11px] text-[var(--text-muted)]">
          {evals.length > 0
            ? `Scored ${evals.length} response${evals.length > 1 ? 's' : ''} in real time.`
            : 'Submit your first answer to see live AI scoring.'}
        </p>
      </div>

      {session.skills && session.skills.length > 0 && (
        <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
          <div className="font-semibold text-[var(--text-primary)] mb-2.5 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#38BDF8]" />
            Skills Evaluated
          </div>
          <div className="flex flex-wrap gap-1.5">
            {session.skills.map((skill) => (
              <span
                key={skill}
                className="px-2.5 py-1 rounded-full bg-[#2563EB]/10 border border-[#2563EB]/25 text-[#38BDF8] text-[11px] font-medium"
              >
                {skill}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
        <div className="font-semibold text-[var(--text-primary)] mb-2.5 flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-[#2563EB]" />
          Topics Covered
        </div>
        {topics.length === 0 ? (
          <p className="text-[11px] text-[var(--text-muted)]">Topics will appear as questions progress.</p>
        ) : (
          <ul className="space-y-1.5">
            {topics.map((topic) => (
              <li key={topic} className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span className="truncate">{topic}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
