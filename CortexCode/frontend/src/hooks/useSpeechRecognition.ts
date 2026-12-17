'use client';

import { useState, useEffect, useRef, useCallback } from 'react';

export type SpeechState = 'idle' | 'starting' | 'listening' | 'paused' | 'error';

interface SpeechRecResultItem {
  transcript: string;
  confidence?: number;
}

interface SpeechRecResult {
  isFinal: boolean;
  0: SpeechRecResultItem;
}

interface SpeechRecEvent {
  resultIndex: number;
  results: ArrayLike<SpeechRecResult>;
}

interface SpeechRec {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string; message?: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecConstructor = new () => SpeechRec;

export const SPEECH_LANGUAGES = [
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-IN', label: 'English (India)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'hi-IN', label: 'Hindi' },
  { code: 'es-ES', label: 'Spanish' },
  { code: 'fr-FR', label: 'French' },
  { code: 'de-DE', label: 'German' },
  { code: 'ja-JP', label: 'Japanese' },
] as const;

interface UseSpeechRecognitionOptions {
  lang?: string;
  onLiveChange?: (liveText: string) => void;
  onError?: (message: string) => void;
  onNotice?: (message: string) => void;
}

interface UseSpeechRecognitionReturn {
  isSupported: boolean;
  isSecureContext: boolean;
  state: SpeechState;
  transcript: string;
  interimTranscript: string;
  liveText: string;
  error: string | null;
  lang: string;
  setLang: (lang: string) => void;
  start: () => Promise<void>;
  pause: () => void;
  resume: () => Promise<void>;
  finish: () => Promise<string>;
  cancel: () => void;
  reset: () => void;
}

function getSpeechConstructor(): SpeechRecConstructor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecConstructor;
    webkitSpeechRecognition?: SpeechRecConstructor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function normalizeSpacing(parts: string[]): string {
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ERROR_MESSAGES: Record<string, string> = {
  'audio-capture': 'No working microphone found. Check your microphone connection and system settings.',
  'not-allowed': 'Microphone permission denied. Please allow microphone access in your browser.',
  'service-not-allowed': 'Speech recognition service is blocked by browser or organization policy.',
  network: 'Network error during speech recognition. Check your internet connection.',
  'bad-grammar': 'Could not process audio. Please try speaking clearly.',
  'language-not-supported': 'Selected speech language is not supported in this browser.',
};

export function useSpeechRecognition(
  options: UseSpeechRecognitionOptions = {}
): UseSpeechRecognitionReturn {
  const { onLiveChange, onError, onNotice } = options;

  const [isSupported, setIsSupported] = useState(false);
  const [isSecureContext, setIsSecureContext] = useState(true);
  const [state, setState] = useState<SpeechState>('idle');
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [lang, setLangState] = useState<string>('en-US');

  const recognitionRef = useRef<SpeechRec | null>(null);
  const committedTextRef = useRef('');
  const sessionFinalSegmentsRef = useRef<string[]>([]);
  const interimTextRef = useRef('');
  const stopIntentRef = useRef<'none' | 'pause' | 'finish' | 'cancel'>('none');
  const finishResolverRef = useRef<((finalText: string) => void) | null>(null);

  const onLiveChangeRef = useRef(onLiveChange);
  const onErrorRef = useRef(onError);
  const onNoticeRef = useRef(onNotice);

  useEffect(() => {
    onLiveChangeRef.current = onLiveChange;
  }, [onLiveChange]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  useEffect(() => {
    onNoticeRef.current = onNotice;
  }, [onNotice]);

  // Detect browser support & HTTPS secure context only on client mount (avoids SSR mismatch)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    setIsSupported(Boolean(getSpeechConstructor()));
    setIsSecureContext(Boolean(window.isSecureContext));

    const savedLang = localStorage.getItem('cortexcode_voice_lang');
    if (savedLang) {
      setLangState(savedLang);
    } else if (navigator.language) {
      const matched = SPEECH_LANGUAGES.find(
        (l) => l.code.toLowerCase() === navigator.language.toLowerCase()
      );
      if (matched) setLangState(matched.code);
    }
  }, []);

  const setLang = useCallback((nextLang: string) => {
    setLangState(nextLang);
    if (typeof window !== 'undefined') {
      localStorage.setItem('cortexcode_voice_lang', nextLang);
    }
  }, []);

  const computeCombinedText = useCallback(() => {
    const sessionFinal = normalizeSpacing(sessionFinalSegmentsRef.current);
    return normalizeSpacing([
      committedTextRef.current,
      sessionFinal,
      interimTextRef.current,
    ]);
  }, []);

  const emitCurrent = useCallback(() => {
    const combined = computeCombinedText();
    onLiveChangeRef.current?.(combined);
    return combined;
  }, [computeCombinedText]);

  const flushSessionToCommitted = useCallback(() => {
    const sessionFinal = normalizeSpacing(sessionFinalSegmentsRef.current);
    committedTextRef.current = normalizeSpacing([
      committedTextRef.current,
      sessionFinal,
      interimTextRef.current,
    ]);
    sessionFinalSegmentsRef.current = [];
    interimTextRef.current = '';
    setTranscript(committedTextRef.current);
    setInterimTranscript('');
    return committedTextRef.current;
  }, []);

  const ensureMicPermission = useCallback(async (): Promise<boolean> => {
    if (typeof window === 'undefined') return false;

    if (!window.isSecureContext) {
      const msg = 'Voice search requires HTTPS (or localhost). Please open CortexCode over HTTPS.';
      setError(msg);
      setState('error');
      onErrorRef.current?.(msg);
      return false;
    }

    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
      } catch (err: unknown) {
        const name = (err as { name?: string })?.name || '';
        let msg = 'Could not access your microphone.';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          msg = 'Microphone permission denied. Please allow microphone access in your browser.';
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          msg = 'No microphone detected. Connect a microphone and try again.';
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          msg = 'Microphone is currently in use by another application.';
        }
        setError(msg);
        setState('error');
        onErrorRef.current?.(msg);
        return false;
      }
    }

    return true;
  }, []);

  const startRecognitionInstance = useCallback(async () => {
    const SpeechRecognition = getSpeechConstructor();
    if (!SpeechRecognition) {
      const msg = 'Voice search is not supported in this browser. Try Chrome, Edge, or Safari.';
      setError(msg);
      setState('error');
      onErrorRef.current?.(msg);
      return;
    }

    setState('starting');
    const micOk = await ensureMicPermission();
    if (!micOk) return;

    if (recognitionRef.current) {
      try {
        stopIntentRef.current = 'pause';
        recognitionRef.current.abort();
      } catch {
        /* ignore */
      }
      recognitionRef.current = null;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = lang || 'en-US';
    recognition.maxAlternatives = 1;
    stopIntentRef.current = 'none';
    sessionFinalSegmentsRef.current = [];
    interimTextRef.current = '';

    recognition.onstart = () => {
      setState('listening');
      setError(null);
    };

    // Rebuild the current recognition session's results in exact index order to prevent duplicates/reordering
    recognition.onresult = (event) => {
      const finals: string[] = [];
      const interims: string[] = [];

      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const piece = res?.[0]?.transcript || '';
        if (!piece.trim()) continue;
        if (res.isFinal) {
          finals.push(piece);
        } else {
          interims.push(piece);
        }
      }

      sessionFinalSegmentsRef.current = finals;
      interimTextRef.current = normalizeSpacing(interims);

      const finalSnapshot = normalizeSpacing([
        committedTextRef.current,
        ...finals,
      ]);
      setTranscript(finalSnapshot);
      setInterimTranscript(interimTextRef.current);
      emitCurrent();
    };

    recognition.onend = () => {
      const intent = stopIntentRef.current;
      recognitionRef.current = null;

      if (intent === 'cancel') {
        committedTextRef.current = '';
        sessionFinalSegmentsRef.current = [];
        interimTextRef.current = '';
        setTranscript('');
        setInterimTranscript('');
        setState('idle');
        return;
      }

      const flushed = flushSessionToCommitted();
      onLiveChangeRef.current?.(flushed);

      if (intent === 'finish') {
        setState('idle');
        if (finishResolverRef.current) {
          const resolve = finishResolverRef.current;
          finishResolverRef.current = null;
          resolve(flushed);
        }
        return;
      }

      if (intent === 'pause') {
        setState('paused');
        return;
      }

      // Unexpected end (browser timeout or silence): preserve recognized text in paused state if we have text
      if (flushed) {
        setState('paused');
        onNoticeRef.current?.('Voice input paused. Click Resume to continue or Done to keep.');
      } else {
        setState('idle');
      }
    };

    recognition.onerror = (event) => {
      const intent = stopIntentRef.current;
      if (event.error === 'aborted' && intent !== 'none') {
        return;
      }

      if (event.error === 'no-speech') {
        const flushed = flushSessionToCommitted();
        if (flushed) {
          stopIntentRef.current = 'pause';
          onNoticeRef.current?.('No speech detected — paused with your text preserved.');
        } else {
          const msg = 'No speech detected. Please speak closer to your microphone.';
          setError(msg);
          setState('error');
          onErrorRef.current?.(msg);
        }
        return;
      }

      const msg = ERROR_MESSAGES[event.error] || 'Voice recognition interrupted. Please try again.';
      setError(msg);
      setState('error');
      onErrorRef.current?.(msg);
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      const msg = 'Failed to start speech recognition. Please try again.';
      setError(msg);
      setState('error');
      onErrorRef.current?.(msg);
    }
  }, [emitCurrent, ensureMicPermission, flushSessionToCommitted, lang]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          stopIntentRef.current = 'cancel';
          recognitionRef.current.abort();
        } catch {
          /* ignore */
        }
      }
    };
  }, []);

  const start = useCallback(async () => {
    committedTextRef.current = '';
    sessionFinalSegmentsRef.current = [];
    interimTextRef.current = '';
    setTranscript('');
    setInterimTranscript('');
    setError(null);
    await startRecognitionInstance();
  }, [startRecognitionInstance]);

  const pause = useCallback(() => {
    if (!recognitionRef.current) {
      setState('paused');
      return;
    }
    stopIntentRef.current = 'pause';
    try {
      recognitionRef.current.stop();
    } catch {
      flushSessionToCommitted();
      setState('paused');
    }
  }, [flushSessionToCommitted]);

  const resume = useCallback(async () => {
    setError(null);
    await startRecognitionInstance();
  }, [startRecognitionInstance]);

  const finish = useCallback((): Promise<string> => {
    return new Promise((resolve) => {
      if (!recognitionRef.current) {
        const flushed = flushSessionToCommitted();
        setState('idle');
        resolve(flushed);
        return;
      }

      stopIntentRef.current = 'finish';
      finishResolverRef.current = resolve;

      // Safety fallback in case browser doesn't fire onend promptly
      const timeoutId = window.setTimeout(() => {
        if (finishResolverRef.current) {
          const r = finishResolverRef.current;
          finishResolverRef.current = null;
          const flushed = flushSessionToCommitted();
          setState('idle');
          r(flushed);
        }
      }, 600);

      const originalResolve = finishResolverRef.current;
      finishResolverRef.current = (text: string) => {
        window.clearTimeout(timeoutId);
        originalResolve(text);
      };

      try {
        recognitionRef.current.stop();
      } catch {
        window.clearTimeout(timeoutId);
        finishResolverRef.current = null;
        const flushed = flushSessionToCommitted();
        setState('idle');
        resolve(flushed);
      }
    });
  }, [flushSessionToCommitted]);

  const cancel = useCallback(() => {
    stopIntentRef.current = 'cancel';
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        /* ignore */
      }
      recognitionRef.current = null;
    }
    committedTextRef.current = '';
    sessionFinalSegmentsRef.current = [];
    interimTextRef.current = '';
    setTranscript('');
    setInterimTranscript('');
    setError(null);
    setState('idle');
  }, []);

  const reset = useCallback(() => {
    cancel();
  }, [cancel]);

  const liveText = computeCombinedText();

  return {
    isSupported,
    isSecureContext,
    state,
    transcript,
    interimTranscript,
    liveText,
    error,
    lang,
    setLang,
    start,
    pause,
    resume,
    finish,
    cancel,
    reset,
  };
}
