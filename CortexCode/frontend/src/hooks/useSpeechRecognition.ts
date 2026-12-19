'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { apiClient } from '@/lib/apiClient';

export type SpeechState = 'idle' | 'starting' | 'listening' | 'paused' | 'transcribing' | 'error';
export type SpeechMode = 'native' | 'fallback' | 'unsupported';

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
  { code: 'en-IN', label: 'English (India)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'hi-IN', label: 'Hindi (हिन्दी)' },
  { code: 'kn-IN', label: 'Kannada (ಕನ್ನಡ)' },
  { code: 'ta-IN', label: 'Tamil (தமிழ்)' },
  { code: 'te-IN', label: 'Telugu (తెలుగు)' },
  { code: 'ml-IN', label: 'Malayalam (മലയാളം)' },
  { code: 'bn-IN', label: 'Bengali (বাংলা)' },
  { code: 'mr-IN', label: 'Marathi (मराठी)' },
  { code: 'gu-IN', label: 'Gujarati (ગુજરાતી)' },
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
  mode: SpeechMode;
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

function canUseMediaRecorderFallback(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  );
}

function pickRecorderMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'audio/webm';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  return '';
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

  const [mode, setMode] = useState<SpeechMode>('unsupported');
  const [isSecureContext, setIsSecureContext] = useState(true);
  const [state, setState] = useState<SpeechState>('idle');
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [lang, setLangState] = useState<string>('en-IN');

  // Native Web Speech refs
  const recognitionRef = useRef<SpeechRec | null>(null);
  const committedTextRef = useRef('');
  const sessionFinalSegmentsRef = useRef<string[]>([]);
  const interimTextRef = useRef('');
  const stopIntentRef = useRef<'none' | 'pause' | 'finish' | 'cancel' | 'restart'>('none');
  const finishResolverRef = useRef<((finalText: string) => void) | null>(null);
  const autoRestartCountRef = useRef(0);
  const fatalErrorRef = useRef(false);

  // MediaRecorder fallback refs
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const fallbackIntervalRef = useRef<number | null>(null);
  const isTranscribingChunkRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const onLiveChangeRef = useRef(onLiveChange);
  const onErrorRef = useRef(onError);
  const onNoticeRef = useRef(onNotice);
  const stateRef = useRef<SpeechState>('idle');
  const langRef = useRef<string>('en-IN');
  const startNativeRef = useRef<(targetLang: string) => boolean>(() => false);

  useEffect(() => {
    onLiveChangeRef.current = onLiveChange;
  }, [onLiveChange]);
  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);
  useEffect(() => {
    onNoticeRef.current = onNotice;
  }, [onNotice]);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    queueMicrotask(() => {
      const hasNative = Boolean(getSpeechConstructor());
      const hasFallback = canUseMediaRecorderFallback();
      setMode(hasNative ? 'native' : hasFallback ? 'fallback' : 'unsupported');
      setIsSecureContext(Boolean(window.isSecureContext));

      const savedLang = localStorage.getItem('cortexcode_voice_lang');
      if (savedLang) {
        setLangState(savedLang);
        langRef.current = savedLang;
      } else if (navigator.language) {
        const matched = SPEECH_LANGUAGES.find(
          (l) => l.code.toLowerCase() === navigator.language.toLowerCase()
        );
        if (matched) {
          setLangState(matched.code);
          langRef.current = matched.code;
        }
      }
    });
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

  const cleanupFallbackResources = useCallback(() => {
    if (fallbackIntervalRef.current !== null) {
      window.clearInterval(fallbackIntervalRef.current);
      fallbackIntervalRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        /* ignore */
      }
    }
    mediaRecorderRef.current = null;
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          /* ignore */
        }
      });
      mediaStreamRef.current = null;
    }
  }, []);

  const transcribeFallbackBlob = useCallback(async (blob: Blob, activeLang: string): Promise<string> => {
    if (!blob || blob.size < 400) return '';
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const formData = new FormData();
    const mime = blob.type || 'audio/webm';
    const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
    formData.append('audio', blob, `voice-input.${ext}`);
    formData.append('language', activeLang);

    const res = await apiClient.post('/api/ai/transcribe', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      signal: controller.signal,
      timeout: 25000,
    });
    const text = res.data?.data?.text;
    return typeof text === 'string' ? text.trim() : '';
  }, []);

  const startFallbackRecorder = useCallback(async () => {
    if (!window.isSecureContext) {
      const msg = 'Voice input requires HTTPS (or localhost). Please open CortexCode over HTTPS.';
      setError(msg);
      setState('error');
      onErrorRef.current?.(msg);
      return;
    }

    cleanupFallbackResources();
    setState('starting');

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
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
      return;
    }

    mediaStreamRef.current = stream;
    recordedChunksRef.current = [];
    stopIntentRef.current = 'none';

    const mimeType = pickRecorderMimeType();
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        recordedChunksRef.current.push(ev.data);
      }
    };

    recorder.onstart = () => {
      setState('listening');
      setError(null);
    };

    recorder.onerror = () => {
      cleanupFallbackResources();
      const msg = 'Microphone recording interrupted. Please try again.';
      setError(msg);
      setState('error');
      onErrorRef.current?.(msg);
    };

    recorder.start(1000);

    // Periodic live transcription preview while recording
    fallbackIntervalRef.current = window.setInterval(async () => {
      if (
        isTranscribingChunkRef.current ||
        stopIntentRef.current !== 'none' ||
        recordedChunksRef.current.length === 0
      ) {
        return;
      }
      isTranscribingChunkRef.current = true;
      try {
        const snapshot = new Blob(recordedChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const spoken = await transcribeFallbackBlob(snapshot, langRef.current);
        if (spoken && stopIntentRef.current === 'none') {
          interimTextRef.current = spoken;
          setInterimTranscript(spoken);
          emitCurrent();
        }
      } catch {
        // Ignore transient periodic preview errors; final flush will handle transcription
      } finally {
        isTranscribingChunkRef.current = false;
      }
    }, 3500);
  }, [cleanupFallbackResources, emitCurrent, transcribeFallbackBlob]);

  // Native Web Speech start: MUST invoke recognition.start() synchronously within user gesture (critical for Safari/iOS/Android)
  const startNativeRecognition = useCallback((targetLang: string) => {
    const SpeechRecognition = getSpeechConstructor();
    if (!SpeechRecognition) return false;

    if (!window.isSecureContext) {
      const msg = 'Voice input requires HTTPS (or localhost). Please open CortexCode over HTTPS.';
      setError(msg);
      setState('error');
      onErrorRef.current?.(msg);
      return false;
    }

    if (recognitionRef.current) {
      try {
        stopIntentRef.current = 'restart';
        recognitionRef.current.abort();
      } catch {
        /* ignore */
      }
      recognitionRef.current = null;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = targetLang || 'en-IN';
    recognition.maxAlternatives = 1;

    stopIntentRef.current = 'none';
    fatalErrorRef.current = false;
    sessionFinalSegmentsRef.current = [];
    interimTextRef.current = '';

    recognition.onstart = () => {
      autoRestartCountRef.current = 0;
      setState('listening');
      setError(null);
    };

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

      const finalSnapshot = normalizeSpacing([committedTextRef.current, ...finals]);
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

      if (intent === 'restart') {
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

      // Unexpected end (mobile/Chrome silence or ~60s limit): auto-continue if no fatal error
      if (!fatalErrorRef.current && autoRestartCountRef.current < 8) {
        autoRestartCountRef.current += 1;
        window.setTimeout(() => {
          if (stopIntentRef.current === 'none' && !fatalErrorRef.current) {
            startNativeRef.current(langRef.current);
          }
        }, 120);
        return;
      }

      if (flushed) {
        setState('paused');
        onNoticeRef.current?.('Voice input paused. Tap Resume to continue or Done to keep.');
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
        // On mobile/desktop, brief silence shouldn't kill an active session if user hasn't stopped
        return;
      }

      fatalErrorRef.current = true;
      const msg = ERROR_MESSAGES[event.error] || 'Voice recognition interrupted. Please try again.';
      setError(msg);
      setState('error');
      onErrorRef.current?.(msg);
    };

    recognitionRef.current = recognition;
    setState('starting');
    try {
      recognition.start();
      return true;
    } catch {
      recognitionRef.current = null;
      const msg = 'Failed to start microphone recognition. Please check microphone permissions.';
      setError(msg);
      setState('error');
      onErrorRef.current?.(msg);
      return false;
    }
  }, [emitCurrent, flushSessionToCommitted]);

  useEffect(() => {
    startNativeRef.current = startNativeRecognition;
  }, [startNativeRecognition]);

  const setLang = useCallback(
    (nextLang: string) => {
      setLangState(nextLang);
      langRef.current = nextLang;
      if (typeof window !== 'undefined') {
        localStorage.setItem('cortexcode_voice_lang', nextLang);
      }
      // Apply language immediately if currently listening in native mode
      if (stateRef.current === 'listening' && getSpeechConstructor()) {
        flushSessionToCommitted();
        startNativeRecognition(nextLang);
      }
    },
    [flushSessionToCommitted, startNativeRecognition]
  );

  // Stop microphone automatically on unmount or when browser tab is hidden
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.hidden && (stateRef.current === 'listening' || stateRef.current === 'starting')) {
        stopIntentRef.current = 'pause';
        if (recognitionRef.current) {
          try {
            recognitionRef.current.stop();
          } catch {
            /* ignore */
          }
        }
        if (mediaRecorderRef.current) {
          cleanupFallbackResources();
          setState('paused');
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      stopIntentRef.current = 'cancel';
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          /* ignore */
        }
        recognitionRef.current = null;
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      cleanupFallbackResources();
    };
  }, [cleanupFallbackResources]);

  const start = useCallback(async () => {
    if (stateRef.current === 'listening' || stateRef.current === 'starting') return;

    committedTextRef.current = '';
    sessionFinalSegmentsRef.current = [];
    interimTextRef.current = '';
    autoRestartCountRef.current = 0;
    fatalErrorRef.current = false;
    setTranscript('');
    setInterimTranscript('');
    setError(null);

    if (getSpeechConstructor()) {
      startNativeRecognition(langRef.current);
      return;
    }

    if (canUseMediaRecorderFallback()) {
      await startFallbackRecorder();
      return;
    }

    const msg = 'Voice input is not supported in this browser.';
    setError(msg);
    setState('error');
    onErrorRef.current?.(msg);
  }, [startFallbackRecorder, startNativeRecognition]);

  const finalizeFallbackSegment = useCallback(async (): Promise<string> => {
    const recorder = mediaRecorderRef.current;
    if (!recorder) {
      cleanupFallbackResources();
      return flushSessionToCommitted();
    }

    const mime = recorder.mimeType || 'audio/webm';
    await new Promise<void>((resolve) => {
      if (recorder.state === 'inactive') {
        resolve();
        return;
      }
      const timer = window.setTimeout(resolve, 400);
      recorder.onstop = () => {
        window.clearTimeout(timer);
        resolve();
      };
      try {
        recorder.stop();
      } catch {
        window.clearTimeout(timer);
        resolve();
      }
    });

    const blob = new Blob(recordedChunksRef.current, { type: mime });
    recordedChunksRef.current = [];
    cleanupFallbackResources();

    if (blob.size >= 400) {
      setState('transcribing');
      try {
        const spoken = await transcribeFallbackBlob(blob, langRef.current);
        interimTextRef.current = '';
        if (spoken) {
          sessionFinalSegmentsRef.current = [spoken];
        }
      } catch (err: unknown) {
        const msg =
          (err as { response?: { data?: { error?: { message?: string } } }; message?: string })?.response?.data
            ?.error?.message || 'Could not transcribe audio. Please check your connection.';
        setError(msg);
        onErrorRef.current?.(msg);
      }
    }

    const flushed = flushSessionToCommitted();
    onLiveChangeRef.current?.(flushed);
    return flushed;
  }, [cleanupFallbackResources, flushSessionToCommitted, transcribeFallbackBlob]);

  const pause = useCallback(() => {
    stopIntentRef.current = 'pause';
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        flushSessionToCommitted();
        setState('paused');
      }
      return;
    }
    if (mediaRecorderRef.current) {
      void finalizeFallbackSegment().then(() => setState('paused'));
      return;
    }
    setState('paused');
  }, [finalizeFallbackSegment, flushSessionToCommitted]);

  const resume = useCallback(async () => {
    setError(null);
    autoRestartCountRef.current = 0;
    fatalErrorRef.current = false;
    if (getSpeechConstructor()) {
      startNativeRecognition(langRef.current);
      return;
    }
    if (canUseMediaRecorderFallback()) {
      await startFallbackRecorder();
    }
  }, [startFallbackRecorder, startNativeRecognition]);

  const finish = useCallback((): Promise<string> => {
    stopIntentRef.current = 'finish';
    if (mediaRecorderRef.current) {
      return finalizeFallbackSegment().then((flushed) => {
        setState('idle');
        return flushed;
      });
    }

    return new Promise((resolve) => {
      if (!recognitionRef.current) {
        const flushed = flushSessionToCommitted();
        setState('idle');
        resolve(flushed);
        return;
      }

      finishResolverRef.current = resolve;
      const timeoutId = window.setTimeout(() => {
        if (finishResolverRef.current) {
          const r = finishResolverRef.current;
          finishResolverRef.current = null;
          const flushed = flushSessionToCommitted();
          setState('idle');
          r(flushed);
        }
      }, 650);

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
  }, [finalizeFallbackSegment, flushSessionToCommitted]);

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
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    recordedChunksRef.current = [];
    cleanupFallbackResources();
    committedTextRef.current = '';
    sessionFinalSegmentsRef.current = [];
    interimTextRef.current = '';
    setTranscript('');
    setInterimTranscript('');
    setError(null);
    setState('idle');
  }, [cleanupFallbackResources]);

  const reset = useCallback(() => {
    cancel();
  }, [cancel]);

  const liveText = normalizeSpacing([transcript, interimTranscript]);

  return {
    isSupported: mode !== 'unsupported',
    isSecureContext,
    mode,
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
