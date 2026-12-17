'use client';

import React, { useRef } from 'react';
import { Mic, MicOff, Pause, Play, X, Check, Send } from 'lucide-react';
import { useSpeechRecognition } from '@/hooks/useSpeechRecognition';
import { useToast } from '@/providers/ToastProvider';

interface VoiceInputProps {
  currentInput: string;
  onLiveTranscript: (fullInputValue: string) => void;
  onSubmitVoice?: (fullInputValue: string) => void;
}

export default function VoiceInput({
  currentInput,
  onLiveTranscript,
  onSubmitVoice,
}: VoiceInputProps) {
  const toast = useToast();
  const baseInputRef = useRef<string>('');

  const buildCombinedInput = (spokenText: string) => {
    const base = baseInputRef.current.trimEnd();
    if (!spokenText) return base;
    return base ? `${base} ${spokenText}` : spokenText;
  };

  const { isSupported, state, liveText, start, pause, resume, finish, cancel } = useSpeechRecognition({
    onLiveChange: (spoken) => {
      onLiveTranscript(buildCombinedInput(spoken));
    },
    onError: (msg) => {
      toast.showError?.('Voice Input', msg) ?? toast.showInfo('Voice Input', msg);
    },
  });

  const handleStart = () => {
    baseInputRef.current = currentInput;
    start();
  };

  const handleCancel = () => {
    cancel();
    onLiveTranscript(baseInputRef.current);
  };

  const handleFinishOnly = () => {
    const finalSpoken = finish();
    onLiveTranscript(buildCombinedInput(finalSpoken));
  };

  const handleFinishAndSend = () => {
    const finalSpoken = finish();
    const combined = buildCombinedInput(finalSpoken);
    onLiveTranscript(combined);
    if (combined.trim() && onSubmitVoice) {
      onSubmitVoice(combined);
    }
  };

  if (!isSupported) {
    return (
      <button
        type="button"
        disabled
        title="Voice input is not supported in this browser (try Chrome, Edge, or Safari)"
        aria-label="Voice input unsupported"
        className="p-2 text-[var(--text-muted)] rounded-xl cursor-not-allowed opacity-45"
      >
        <MicOff size={16} />
      </button>
    );
  }

  if (state === 'listening' || state === 'paused') {
    const isPaused = state === 'paused';
    return (
      <div
        role="region"
        aria-label="Voice input controls"
        className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-secondary)] px-2.5 py-1 text-xs shadow-sm"
      >
        <span className="inline-flex items-center gap-1.5 pl-1 pr-1 font-medium text-[var(--text-primary)]">
          <span
            className={`h-2 w-2 rounded-full ${
              isPaused ? 'bg-amber-400' : 'bg-rose-500'
            }`}
          />
          <span className="text-[11px]">{isPaused ? 'Paused' : 'Listening'}</span>
        </span>

        {/* Pause / Resume */}
        <button
          type="button"
          onClick={isPaused ? resume : pause}
          title={isPaused ? 'Resume voice input' : 'Pause voice input'}
          aria-label={isPaused ? 'Resume voice input' : 'Pause voice input'}
          className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          {isPaused ? <Play size={12} /> : <Pause size={12} />}
          <span className="hidden sm:inline">{isPaused ? 'Resume' : 'Pause'}</span>
        </button>

        {/* Cancel */}
        <button
          type="button"
          onClick={handleCancel}
          title="Cancel voice input"
          aria-label="Cancel voice input"
          className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-rose-400 transition-colors cursor-pointer"
        >
          <X size={12} />
          <span className="hidden sm:inline">Cancel</span>
        </button>

        {/* Finish (keep in input) */}
        <button
          type="button"
          onClick={handleFinishOnly}
          title="Finish voice input"
          aria-label="Finish voice input"
          className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-hover)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:opacity-90 transition cursor-pointer"
        >
          <Check size={12} />
          <span>Done</span>
        </button>

        {/* Finish & Submit */}
        {onSubmitVoice && (
          <button
            type="button"
            onClick={handleFinishAndSend}
            disabled={!buildCombinedInput(liveText).trim()}
            title="Finish and submit message"
            aria-label="Finish and submit message"
            className="inline-flex items-center gap-1 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-40 px-2.5 py-1 text-[11px] font-semibold text-white transition cursor-pointer"
          >
            <Send size={11} />
            <span className="hidden sm:inline">Send</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={handleStart}
      title={state === 'error' ? 'Retry voice input' : 'Start voice input'}
      aria-label="Start voice input"
      className={`p-2 rounded-xl transition-colors cursor-pointer ${
        state === 'error'
          ? 'text-rose-400 hover:bg-rose-500/10'
          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
      }`}
    >
      <Mic size={16} />
    </button>
  );
}
