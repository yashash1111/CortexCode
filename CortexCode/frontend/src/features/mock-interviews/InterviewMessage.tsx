'use client';

import React from 'react';
import { Bot, User, Volume2, VolumeX } from 'lucide-react';
import { CodeBlock } from '@/components/CodeBlock';
import { useTextToSpeech } from '@/hooks/useTextToSpeech';
import { InterviewFeedbackCard } from './InterviewFeedbackCard';
import type { MockInterviewMessage, StrictQuestionEvaluation } from './interview.types';

function formatInlineTokens(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-[var(--text-primary)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-default)] font-mono text-[12px] text-[#38BDF8]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function renderFormattedText(text: string): React.ReactNode {
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5 leading-relaxed">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
        if (headingMatch) {
          return (
            <h4 key={i} className="text-sm font-bold text-[var(--text-primary)] pt-1">
              {formatInlineTokens(headingMatch[2])}
            </h4>
          );
        }
        const bulletMatch = trimmed.match(/^[-*]\s+(.+)$/);
        if (bulletMatch) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="text-[#38BDF8] font-bold mt-0.5">•</span>
              <span>{formatInlineTokens(bulletMatch[1])}</span>
            </div>
          );
        }
        return <p key={i}>{formatInlineTokens(line)}</p>;
      })}
    </div>
  );
}

export function InterviewMessage({
  message,
  voiceEnabled,
  isStreaming,
}: {
  message: MockInterviewMessage;
  voiceEnabled?: boolean;
  isStreaming?: boolean;
}) {
  const isInterviewer = message.role === 'interviewer';
  const tts = useTextToSpeech();
  const strictEval = message.metadata?.evaluation as StrictQuestionEvaluation | undefined;

  if (strictEval) {
    return (
      <div className="flex gap-3 justify-start">
        <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-white shrink-0 shadow-md shadow-[#2563EB]/20 mt-0.5">
          <Bot className="w-4 h-4" />
        </div>
        <InterviewFeedbackCard evaluation={strictEval} questionNumber={message.questionNumber} />
      </div>
    );
  }

  const renderBody = (content: string) => {
    const blocks = content.split(/(```[\s\S]*?```)/g);
    return blocks.map((block, idx) => {
      if (block.startsWith('```') && block.endsWith('```')) {
        const lines = block.slice(3, -3).split('\n');
        const lang = lines[0]?.trim() || 'code';
        const codeBody = lines.slice(1).join('\n');
        return <CodeBlock key={idx} code={codeBody} language={lang} />;
      }
      return <React.Fragment key={idx}>{renderFormattedText(block)}</React.Fragment>;
    });
  };

  return (
    <div className={`flex gap-3 animate-auth-card ${isInterviewer ? 'justify-start' : 'justify-end'}`}>
      {isInterviewer && (
        <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-white shrink-0 shadow-md shadow-[#2563EB]/20 mt-0.5">
          <Bot className="w-4 h-4" />
        </div>
      )}

      <div
        className={`rounded-2xl border p-4 text-sm max-w-2xl ${
          isInterviewer
            ? 'bg-[var(--bg-card)] border-[var(--border-default)] text-[var(--text-secondary)] rounded-tl-sm shadow-sm'
            : 'bg-[#2563EB]/10 border-[#2563EB]/30 text-[var(--text-primary)] rounded-tr-sm'
        }`}
      >
        <div className="flex items-center justify-between gap-3 mb-2 pb-1.5 border-b border-[var(--border-default)] text-[11px]">
          <span className="font-semibold text-[var(--text-primary)]">
            {isInterviewer ? 'CortexCode AI Interviewer' : 'Your Response'}
            {message.questionNumber ? ` · Q${message.questionNumber}` : ''}
          </span>
          <div className="flex items-center gap-2">
            {message.topic && (
              <span className="px-2 py-0.5 rounded-full bg-[#2563EB]/10 border border-[#2563EB]/25 text-[#38BDF8] text-[10px] font-medium">
                {message.topic}
              </span>
            )}
            {isInterviewer && voiceEnabled && tts.isSupported && !isStreaming && (
              <button
                type="button"
                onClick={() => (tts.isSpeaking ? tts.stop() : tts.speak(message.content))}
                className="p-1 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--text-muted)] hover:text-[#38BDF8] transition-colors cursor-pointer"
                title={tts.isSpeaking ? 'Stop reading' : 'Read question aloud'}
              >
                {tts.isSpeaking ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>
        </div>

        {message.content ? (
          renderBody(message.content)
        ) : isStreaming ? (
          <div className="flex items-center gap-1.5 py-1 text-xs text-[var(--text-muted)]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8] animate-bounce" />
            <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8] animate-bounce [animation-delay:150ms]" />
            <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8] animate-bounce [animation-delay:300ms]" />
            <span className="ml-1">Formulating feedback & next question...</span>
          </div>
        ) : null}
      </div>

      {!isInterviewer && (
        <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#0F172A] to-[#2563EB] flex items-center justify-center text-white shrink-0 shadow-md mt-0.5">
          <User className="w-4 h-4" />
        </div>
      )}
    </div>
  );
}
