'use client';

import React from 'react';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Sparkles,
  Terminal,
  Lightbulb,
  BookOpen,
  ShieldAlert,
} from 'lucide-react';
import { CodeBlock } from '@/components/CodeBlock';
import type { StrictQuestionEvaluation } from './interview.types';

export function InterviewFeedbackCard({
  evaluation,
  questionNumber,
}: {
  evaluation: StrictQuestionEvaluation;
  questionNumber?: number | null;
}) {
  const score = evaluation.scoreOutOf5;
  const tierColor =
    score >= 4
      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
      : score >= 2.5
        ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
        : 'bg-rose-500/15 text-rose-400 border-rose-500/30';

  const metrics = [
    { label: 'Technical', val: evaluation.breakdown.technicalCorrectness },
    { label: 'Implementation', val: evaluation.breakdown.implementation },
    { label: 'Reasoning', val: evaluation.breakdown.reasoning },
    { label: 'Explanation', val: evaluation.breakdown.explanation },
    { label: 'Efficiency', val: evaluation.breakdown.efficiency },
  ];

  const exec = evaluation.codeExecution;

  return (
    <div className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 sm:p-5 space-y-4 shadow-md animate-auth-card max-w-3xl">
      {/* Header & Score Out of 5 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--border-default)]">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-white shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-[var(--text-primary)]">
              Technical Evaluation{questionNumber ? ` · Question ${questionNumber}` : ''}
            </h4>
            <p className="text-[11px] text-[var(--text-muted)]">
              Rubric-based grading across accuracy, reasoning, edge cases &amp; complexity
            </p>
          </div>
        </div>

        <div className={`px-3.5 py-1.5 rounded-xl border text-sm font-black shrink-0 ${tierColor}`}>
          Score: {score.toFixed(1)} / 5.0
        </div>
      </div>

      {/* 5-Metric Breakdown */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {metrics.map((m) => (
          <div
            key={m.label}
            className="p-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-center"
          >
            <div className="text-[10px] text-[var(--text-muted)]">{m.label}</div>
            <div className="text-xs font-bold text-[var(--text-primary)] mt-0.5">
              {m.val.toFixed(1)} / 5
            </div>
          </div>
        ))}
      </div>

      {/* Automated Code Execution / Static Validation */}
      {exec && exec.mode !== 'not_applicable' && (
        <div className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-[#38BDF8]" />
              Code Validation ({exec.language})
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                exec.mode === 'sandbox_executed'
                  ? 'bg-[#2563EB]/15 text-[#38BDF8] border-[#2563EB]/30'
                  : 'bg-amber-500/15 text-amber-400 border-amber-500/30'
              }`}
            >
              {exec.mode === 'sandbox_executed'
                ? 'Isolated Sandbox Executed'
                : 'Static Analysis Only (Runtime Unavailable)'}
            </span>
          </div>

          <p className="text-xs text-[var(--text-secondary)]">{exec.summary}</p>
          {exec.syntaxError && (
            <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-[11px] font-mono text-rose-400">
              {exec.syntaxError}
            </div>
          )}

          {exec.testResults && exec.testResults.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead>
                  <tr className="border-b border-[var(--border-default)] text-[var(--text-muted)]">
                    <th className="py-1.5 pr-3">Test Case</th>
                    <th className="py-1.5 pr-3">Expected</th>
                    <th className="py-1.5 pr-3">Actual</th>
                    <th className="py-1.5">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-default)]">
                  {exec.testResults.map((tc, i) => (
                    <tr key={i}>
                      <td className="py-1.5 pr-3 font-medium text-[var(--text-primary)]">{tc.name}</td>
                      <td className="py-1.5 pr-3 font-mono text-[var(--text-secondary)]">{tc.expected}</td>
                      <td className="py-1.5 pr-3 font-mono text-[var(--text-secondary)]">{tc.actual}</td>
                      <td className="py-1.5">
                        {tc.passed ? (
                          <span className="text-emerald-400 font-semibold">PASS</span>
                        ) : (
                          <span className="text-rose-400 font-semibold">FAIL</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Right / Wrong / Missing */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
        <div className="p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20 space-y-1.5">
          <div className="font-bold text-emerald-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5" /> What You Got Right
          </div>
          {evaluation.whatGotRight.length === 0 ? (
            <p className="text-[11px] text-[var(--text-muted)]">No accurate technical points identified.</p>
          ) : (
            <ul className="space-y-1 text-[11px] text-[var(--text-secondary)]">
              {evaluation.whatGotRight.map((item, i) => (
                <li key={i}>• {item}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="p-3 rounded-xl bg-rose-500/5 border border-rose-500/20 space-y-1.5">
          <div className="font-bold text-rose-400 flex items-center gap-1.5">
            <XCircle className="w-3.5 h-3.5" /> What Is Wrong
          </div>
          {evaluation.whatIsWrong.length === 0 ? (
            <p className="text-[11px] text-[var(--text-muted)]">No incorrect statements detected.</p>
          ) : (
            <ul className="space-y-1 text-[11px] text-[var(--text-secondary)]">
              {evaluation.whatIsWrong.map((item, i) => (
                <li key={i}>• {item}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="p-3 rounded-xl bg-amber-500/5 border border-amber-500/20 space-y-1.5">
          <div className="font-bold text-amber-400 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" /> What Is Missing
          </div>
          {evaluation.whatIsMissing.length === 0 ? (
            <p className="text-[11px] text-[var(--text-muted)]">All key rubric points covered.</p>
          ) : (
            <ul className="space-y-1 text-[11px] text-[var(--text-secondary)]">
              {evaluation.whatIsMissing.map((item, i) => (
                <li key={i}>• {item}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Why Mistakes Are Incorrect & Correct Explanation */}
      <div className="space-y-2.5 text-xs">
        {evaluation.whyMistakesAreIncorrect && (
          <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-1">
            <div className="font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-rose-400" /> Why Mistakes Are Incorrect
            </div>
            <p className="text-[var(--text-secondary)] leading-relaxed">
              {evaluation.whyMistakesAreIncorrect}
            </p>
          </div>
        )}

        <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-1">
          <div className="font-bold text-[var(--text-primary)] flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-[#38BDF8]" /> Correct Explanation
          </div>
          <p className="text-[var(--text-secondary)] leading-relaxed">{evaluation.correctExplanation}</p>
          {evaluation.complexityAssessment && (
            <p className="text-[11px] text-[#38BDF8] pt-1">
              Complexity: {evaluation.complexityAssessment}
            </p>
          )}
        </div>
      </div>

      {/* Improved Implementation / Ideal Answer */}
      {(evaluation.improvedImplementation?.code || evaluation.improvedImplementation?.idealAnswer) && (
        <div className="space-y-2 text-xs">
          <div className="font-bold text-[var(--text-primary)]">Improved Implementation / Ideal Answer</div>
          {evaluation.improvedImplementation.idealAnswer && (
            <p className="text-[var(--text-secondary)] leading-relaxed">
              {evaluation.improvedImplementation.idealAnswer}
            </p>
          )}
          {evaluation.improvedImplementation.code && (
            <CodeBlock
              code={evaluation.improvedImplementation.code}
              language={evaluation.improvedImplementation.language || 'javascript'}
            />
          )}
        </div>
      )}

      {/* Specific Suggestions */}
      {evaluation.suggestionsToImprove.length > 0 && (
        <div className="p-3 rounded-xl bg-[#2563EB]/10 border border-[#2563EB]/25 space-y-1 text-xs">
          <div className="font-bold text-[#38BDF8] flex items-center gap-1.5">
            <Lightbulb className="w-3.5 h-3.5" /> Specific Suggestions to Improve
          </div>
          <ul className="space-y-1 text-[11px] text-[var(--text-secondary)]">
            {evaluation.suggestionsToImprove.map((s, i) => (
              <li key={i}>• {s}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
