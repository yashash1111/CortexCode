'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  PanelRight,
  Flag,
  Volume2,
  VolumeX,
  Loader2,
  AlertCircle,
  Sparkles,
  ArrowRight,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import { InterviewTimer } from './InterviewTimer';
import { InterviewProgress } from './InterviewProgress';
import { InterviewMessage } from './InterviewMessage';
import { InterviewComposer } from './InterviewComposer';
import {
  advanceToNextQuestion,
  finishInterviewSession,
  pauseInterviewSession,
  restartInterviewSession,
  resumeInterviewSession,
  skipInterviewQuestion,
  streamInterviewAnswer,
} from './interview.api';
import { useToast } from '@/providers/ToastProvider';
import type {
  MockInterviewMessage,
  MockInterviewReportData,
  MockInterviewSession,
} from './interview.types';

export function InterviewWorkbench({
  initialSession,
  onBack,
  onCompleted,
}: {
  initialSession: MockInterviewSession;
  onBack: () => void;
  onCompleted: (session: MockInterviewSession, report: MockInterviewReportData) => void;
}) {
  const toast = useToast();
  const [session, setSession] = useState<MockInterviewSession>(initialSession);
  const [messages, setMessages] = useState<MockInterviewMessage[]>(initialSession.messages || []);
  const [streamingContent, setStreamingContent] = useState<string>('');
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [isAdvancing, setIsAdvancing] = useState(false);
  const [activityText, setActivityText] = useState<string>('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [isFinishing, setIsFinishing] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [showDrawer, setShowDrawer] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const streamAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, activityText, streamingContent]);

  const currentQuestionEvaluated = (session.evaluations || []).some(
    (e) => e.questionNumber === (session.questionsAsked || 1)
  );
  const hasMoreQuestions = (session.questionsAsked || 1) < session.questionLimit;
  const isCompleted = session.status === 'completed';

  const handleSubmit = async (payload: {
    answer: string;
    code?: string;
    language?: string;
    action: 'answer' | 'clarification';
  }) => {
    if (isEvaluating || isAdvancing || isCompleted) return;
    setErrorBanner(null);
    setIsEvaluating(true);
    setStreamingContent('');
    setActivityText(
      payload.action === 'clarification'
        ? 'Preparing clarification...'
        : 'Evaluating answer & streaming interviewer response...'
    );

    const optimisticCandidate: MockInterviewMessage = {
      id: `opt-${Date.now()}`,
      sessionId: session.id,
      role: 'candidate',
      content: payload.code
        ? `${payload.answer}\n\n\`\`\`${payload.language || 'javascript'}\n${payload.code}\n\`\`\``
        : payload.answer,
      questionNumber: session.questionsAsked || 1,
      topic: session.currentTopic,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticCandidate]);

    const controller = new AbortController();
    streamAbortRef.current = controller;

    try {
      await streamInterviewAnswer(session.id, payload, {
        signal: controller.signal,
        onActivity: (_stage, detail) => setActivityText(detail),
        onToken: (chunk) => setStreamingContent((prev) => prev + chunk),
        onComplete: (completedPayload) => {
          setSession(completedPayload.session);
          setMessages(completedPayload.session.messages || []);
          setStreamingContent('');
          if (completedPayload.codeExecutionSummary) {
            toast.showInfo('Code Execution Complete', 'Sandbox results included in evaluation.');
          }
        },
      });
    } catch (err: unknown) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        const msg = err instanceof Error ? err.message : 'Unable to evaluate answer.';
        setErrorBanner(msg);
        toast.showError('Interview Error', msg);
      }
      setStreamingContent('');
    } finally {
      streamAbortRef.current = null;
      setIsEvaluating(false);
      setActivityText('');
    }
  };

  const handleNextQuestion = async () => {
    if (isAdvancing || isEvaluating || !hasMoreQuestions || isCompleted) return;
    setErrorBanner(null);
    setIsAdvancing(true);
    setActivityText(`Generating Question ${(session.questionsAsked || 1) + 1}...`);
    try {
      const res = await advanceToNextQuestion(session.id);
      setSession(res.session);
      setMessages(res.session.messages || []);
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not generate next question.');
    } finally {
      setIsAdvancing(false);
      setActivityText('');
    }
  };

  const handleSkip = async () => {
    if (isEvaluating || isAdvancing || isCompleted || !hasMoreQuestions) return;
    setErrorBanner(null);
    setIsAdvancing(true);
    setActivityText('Skipping to next question...');
    try {
      const res = await skipInterviewQuestion(session.id);
      setSession(res.session);
      setMessages(res.session.messages || []);
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not skip question.');
    } finally {
      setIsAdvancing(false);
      setActivityText('');
    }
  };

  const handleFinish = async () => {
    if (isFinishing) return;
    setConfirmFinish(false);
    setIsFinishing(true);
    setErrorBanner(null);
    try {
      const result = await finishInterviewSession(session.id);
      onCompleted(result.session, result.report);
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not generate final report.');
    } finally {
      setIsFinishing(false);
    }
  };

  const [isTogglingPause, setIsTogglingPause] = useState(false);
  const [isRestarting, setIsRestarting] = useState(false);
  const isPaused = session.status === 'paused';

  const handleTogglePause = async () => {
    if (isTogglingPause || isCompleted) return;
    setIsTogglingPause(true);
    setErrorBanner(null);
    try {
      const updated = isPaused
        ? await resumeInterviewSession(session.id)
        : await pauseInterviewSession(session.id);
      setSession(updated);
      toast.showInfo(
        updated.status === 'paused' ? 'Interview Paused' : 'Interview Resumed',
        updated.status === 'paused'
          ? 'Progress saved. Resume anytime.'
          : 'Welcome back—continue your response.'
      );
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to update interview state.');
    } finally {
      setIsTogglingPause(false);
    }
  };

  const handleRestart = async () => {
    if (isRestarting) return;
    if (!window.confirm('Restart this mock interview from Question 1? Current answers will be cleared.')) {
      return;
    }
    setIsRestarting(true);
    setErrorBanner(null);
    try {
      const restarted = await restartInterviewSession(session.id);
      setSession(restarted);
      setMessages(restarted.messages || []);
      toast.showSuccess('Interview Restarted', 'Fresh Question 1 generated.');
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to restart interview.');
    } finally {
      setIsRestarting(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden animate-auth-card">
      {/* Top Bar */}
      <div className="px-4 py-3 border-b border-[var(--border-default)] bg-[var(--header-bg)] backdrop-blur-xl flex items-center justify-between gap-3 shrink-0 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="p-2 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[var(--text-secondary)] cursor-pointer transition-colors"
            title="Back to Mock Interview Studio"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-[var(--text-primary)] truncate">
                {session.title || `${session.role} Mock Interview`}
              </h2>
              <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-500 text-[10px] font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Strict Rubric 0–5
              </span>
            </div>
            <p className="text-[11px] text-[var(--text-muted)] truncate">
              {session.interviewType} · {session.currentDifficulty || session.difficulty} · Question{' '}
              {Math.min(session.questionsAsked || 1, session.questionLimit)} of {session.questionLimit}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <InterviewTimer
            startedAt={session.startedAt}
            durationMinutes={session.durationMinutes}
            isCompleted={isCompleted}
          />

          <button
            type="button"
            onClick={() => setVoiceEnabled((v) => !v)}
            className={`p-2 rounded-xl border text-xs transition-colors cursor-pointer ${
              voiceEnabled
                ? 'bg-[#2563EB]/15 border-[#2563EB]/40 text-[#38BDF8]'
                : 'bg-[var(--bg-card)] border-[var(--border-default)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
            title={voiceEnabled ? 'Disable voice features' : 'Enable voice features'}
          >
            {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setShowDrawer((v) => !v)}
            className="lg:hidden p-2 rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] text-[var(--text-secondary)] cursor-pointer"
            title="Toggle interview progress"
          >
            <PanelRight className="w-4 h-4" />
          </button>

          {!isCompleted && (
            <>
              <button
                type="button"
                onClick={() => void handleTogglePause()}
                disabled={isTogglingPause || isFinishing}
                className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer disabled:opacity-50"
                title={isPaused ? 'Resume interview' : 'Pause interview'}
              >
                {isPaused ? <Play className="w-3.5 h-3.5 text-emerald-500" /> : <Pause className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{isPaused ? 'Resume' : 'Pause'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleRestart()}
                disabled={isRestarting || isFinishing}
                className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-secondary)] cursor-pointer disabled:opacity-50"
                title="Restart interview"
              >
                {isRestarting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">Restart</span>
              </button>
            </>
          )}

          {!isCompleted &&
            (confirmFinish ? (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleFinish}
                  disabled={isFinishing}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                >
                  Confirm Finish
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmFinish(false)}
                  className="px-2.5 py-1.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-muted)] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (!hasMoreQuestions && currentQuestionEvaluated) {
                    handleFinish();
                  } else {
                    setConfirmFinish(true);
                  }
                }}
                disabled={isFinishing || isEvaluating || isAdvancing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] hover:from-[#1D4ED8] hover:to-[#0284C7] text-white text-xs font-semibold shadow-sm transition-all disabled:opacity-50 cursor-pointer"
              >
                {isFinishing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Flag className="w-3.5 h-3.5" />}
                <span>{isFinishing ? 'Generating Report...' : 'Finish & Evaluate'}</span>
              </button>
            ))}
        </div>
      </div>

      {errorBanner && (
        <div className="mx-4 mt-3 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500 flex items-center gap-2 shrink-0">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorBanner}</span>
        </div>
      )}

      {/* Main Split View */}
      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 custom-scrollbar">
            {messages.map((msg) => (
              <InterviewMessage key={msg.id} message={msg} voiceEnabled={voiceEnabled} />
            ))}

            {streamingContent && (
              <div className="pl-11">
                <div className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 text-sm text-[var(--text-primary)] whitespace-pre-wrap leading-relaxed shadow-sm">
                  {streamingContent}
                </div>
              </div>
            )}

            {activityText && (
              <div className="flex items-center justify-between gap-2.5 text-xs text-[var(--accent-primary)] pl-11">
                <span className="inline-flex items-center gap-2">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{activityText}</span>
                </span>
                {isEvaluating && streamAbortRef.current && (
                  <button
                    type="button"
                    onClick={() => streamAbortRef.current?.abort()}
                    className="px-2.5 py-1 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-400 text-[11px] font-medium hover:bg-rose-500/20 cursor-pointer"
                  >
                    Stop
                  </button>
                )}
              </div>
            )}

            {/* Explicit Next Question / Finish Bar after Mandatory Evaluation */}
            {!isCompleted && currentQuestionEvaluated && !isEvaluating && !isAdvancing && (
              <div className="pl-11 flex items-center gap-3 flex-wrap animate-auth-card">
                {hasMoreQuestions ? (
                  <button
                    type="button"
                    onClick={handleNextQuestion}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] hover:from-[#1D4ED8] hover:to-[#0284C7] text-white text-xs font-bold shadow-md cursor-pointer"
                  >
                    <span>
                      Next Question (Q{(session.questionsAsked || 1) + 1} of {session.questionLimit})
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleFinish}
                    disabled={isFinishing}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md cursor-pointer"
                  >
                    <Flag className="w-4 h-4" />
                    <span>Finish &amp; View Final Report</span>
                  </button>
                )}
              </div>
            )}

            <div ref={bottomRef} />
          </div>

          <InterviewComposer
            onSubmit={handleSubmit}
            onSkip={handleSkip}
            onStopStreaming={() => {}}
            isStreaming={isEvaluating || isAdvancing}
            isCompleted={isCompleted}
            awaitingNext={currentQuestionEvaluated}
            defaultLanguage={session.preferredLanguage}
            voiceEnabled={voiceEnabled}
          />
        </div>

        <aside className="hidden lg:block w-80 border-l border-[var(--border-default)] bg-[var(--bg-secondary)]/50 p-4 overflow-y-auto custom-scrollbar shrink-0">
          <InterviewProgress session={{ ...session, messages }} />
        </aside>

        {showDrawer && (
          <div className="lg:hidden absolute inset-y-0 right-0 w-80 max-w-full bg-[var(--bg-secondary)] border-l border-[var(--border-default)] p-4 overflow-y-auto z-30 shadow-2xl">
            <InterviewProgress session={{ ...session, messages }} />
          </div>
        )}
      </div>
    </div>
  );
}
