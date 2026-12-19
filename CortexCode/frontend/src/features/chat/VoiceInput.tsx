'use client';

import React, { useRef, useState } from 'react';
import { Mic, Pause, Play, X, Check, Send, Loader2, Globe } from 'lucide-react';
import { SPEECH_LANGUAGES, useSpeechRecognition } from '@/hooks/useSpeechRecognition';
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
  const submittingRef = useRef(false);
  const [showLangMenu, setShowLangMenu] = useState(false);

  const buildCombinedInput = (spokenText: string) => {
    const base = baseInputRef.current.trimEnd();
    if (!spokenText) return base;
    return base ? `${base} ${spokenText}` : spokenText;
  };

  const {
    isSupported,
    isSecureContext,
    state,
    liveText,
    lang,
    setLang,
    start,
    pause,
    resume,
    finish,
    cancel,
  } = useSpeechRecognition({
    onLiveChange: (spoken) => {
      onLiveTranscript(buildCombinedInput(spoken));
    },
    onError: (msg) => {
      toast.showError('Voice Input', msg);
    },
    onNotice: (msg) => {
      toast.showInfo('Voice Input', msg);
    },
  });

  const handleStart = () => {
    if (submittingRef.current) return;
    baseInputRef.current = currentInput;
    // Call synchronously so Safari/iOS/Android preserve the user gesture token
    void start();
  };

  const handleCancel = () => {
    setShowLangMenu(false);
    cancel();
    onLiveTranscript(baseInputRef.current);
  };

  const handleFinishOnly = async () => {
    setShowLangMenu(false);
    const finalSpoken = await finish();
    onLiveTranscript(buildCombinedInput(finalSpoken));
  };

  const handleFinishAndSend = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setShowLangMenu(false);
    try {
      const finalSpoken = await finish();
      const combined = buildCombinedInput(finalSpoken).trim();
      onLiveTranscript(combined);
      if (combined && onSubmitVoice) {
        onSubmitVoice(combined);
      }
    } finally {
      submittingRef.current = false;
    }
  };

  // Do not show a working mic button when the browser/context cannot capture voice
  if (!isSupported || !isSecureContext) {
    return null;
  }

  if (state === 'starting' || state === 'transcribing') {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--bg-secondary)] border border-[var(--border-default)] px-3 py-1.5 text-xs text-[var(--text-secondary)]">
        <Loader2 size={13} className="animate-spin text-[var(--accent-primary)]" />
        <span className="text-[11px] font-medium">
          {state === 'transcribing' ? 'Transcribing...' : 'Starting mic...'}
        </span>
      </div>
    );
  }

  if (state === 'listening' || state === 'paused') {
    const isPaused = state === 'paused';
    const activeLangShort = lang.split('-')[0].toUpperCase();

    return (
      <div
        role="region"
        aria-label="Voice input controls"
        className="relative inline-flex flex-wrap items-center gap-1 rounded-2xl sm:rounded-full bg-[var(--bg-secondary)] border border-[var(--border-default)] px-2.5 py-1 text-xs shadow-sm max-w-full"
      >
        {/* Live Listening / Paused Indicator */}
        <span className="inline-flex items-center gap-1.5 pl-1 pr-1.5 font-medium text-[var(--text-primary)]">
          <span
            className={`h-2 w-2 rounded-full transition-colors ${
              isPaused ? 'bg-amber-400' : 'bg-emerald-500 animate-pulse'
            }`}
          />
          <span className="text-[11px]">{isPaused ? 'Paused' : 'Listening'}</span>
        </span>

        {/* Compact Live Transcription Preview */}
        {liveText && (
          <span
            title={liveText}
            className="hidden md:inline-block max-w-[160px] truncate text-[11px] text-[var(--text-muted)] italic px-1"
          >
            &ldquo;{liveText}&rdquo;
          </span>
        )}

        {/* Language Selector */}
        <div className="relative">
          <button
            type="button"
            onClick={() => setShowLangMenu((v) => !v)}
            title="Select speech language"
            aria-label="Select speech language"
            className="inline-flex items-center gap-1 rounded-full px-2 py-1 min-h-[28px] text-[10px] font-semibold text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <Globe size={11} />
            <span>{activeLangShort}</span>
          </button>

          {showLangMenu && (
            <div className="absolute bottom-9 left-0 z-50 w-48 max-h-56 overflow-y-auto rounded-xl bg-[var(--dropdown-bg)] border border-[var(--dropdown-border)] p-1 shadow-xl">
              {SPEECH_LANGUAGES.map((item) => (
                <button
                  key={item.code}
                  type="button"
                  onClick={() => {
                    setLang(item.code);
                    setShowLangMenu(false);
                  }}
                  className={`w-full text-left px-2.5 py-2 rounded-lg text-[11px] transition-colors cursor-pointer ${
                    lang === item.code
                      ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Pause / Resume */}
        <button
          type="button"
          onClick={isPaused ? () => void resume() : pause}
          title={isPaused ? 'Resume listening' : 'Pause listening'}
          aria-label={isPaused ? 'Resume listening' : 'Pause listening'}
          className="inline-flex items-center gap-1 rounded-full px-2 py-1 min-h-[28px] text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
        >
          {isPaused ? <Play size={12} /> : <Pause size={12} />}
          <span className="hidden sm:inline">{isPaused ? 'Resume' : 'Pause'}</span>
        </button>

        {/* Cancel */}
        <button
          type="button"
          onClick={handleCancel}
          title="Discard voice input"
          aria-label="Cancel voice input"
          className="inline-flex items-center gap-1 rounded-full px-2 py-1 min-h-[28px] text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-rose-400 transition-colors cursor-pointer"
        >
          <X size={12} />
          <span className="hidden sm:inline">Cancel</span>
        </button>

        {/* Done (keep in input so user can edit before sending) */}
        <button
          type="button"
          onClick={() => void handleFinishOnly()}
          title="Finish and keep text in input"
          aria-label="Finish voice input"
          className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-hover)] px-2.5 py-1 min-h-[28px] text-[11px] font-semibold text-[var(--text-primary)] hover:opacity-90 transition cursor-pointer"
        >
          <Check size={12} />
          <span>Done</span>
        </button>

        {/* Submit */}
        {onSubmitVoice && (
          <button
            type="button"
            onClick={() => void handleFinishAndSend()}
            disabled={!currentInput.trim() && !liveText.trim()}
            title="Finish and submit"
            aria-label="Finish and submit voice search"
            className="inline-flex items-center gap-1 rounded-full bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-40 px-2.5 py-1 min-h-[28px] text-[11px] font-semibold text-white transition cursor-pointer"
          >
            <Send size={11} />
            <span className="hidden sm:inline">Submit</span>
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
      className={`p-2 min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl transition-all cursor-pointer ${
        state === 'error'
          ? 'text-rose-400 hover:bg-rose-500/10'
          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
      }`}
    >
      <Mic size={16} />
    </button>
  );
}
