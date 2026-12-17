'use client';

import { useState, useEffect, useRef, useCallback } from 'react';

export type SpeechState = 'idle' | 'listening' | 'paused' | 'error';

interface SpeechRecResultItem {
  transcript: string;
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
  onerror: ((event: { error: string }) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecConstructor = new () => SpeechRec;

interface UseSpeechRecognitionOptions {
  onLiveChange?: (liveText: string) => void;
  onError?: (message: string) => void;
}

interface UseSpeechRecognitionReturn {
  isSupported: boolean;
  state: SpeechState;
  transcript: string;
  interimTranscript: string;
  liveText: string;
  error: string | null;
  start: () => void;
  pause: () => void;
  resume: () => void;
  finish: () => string;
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

const ERROR_MESSAGES: Record<string, string> = {
  'no-speech': 'No speech detected. Check your microphone and try again.',
  'audio-capture': 'Microphone not accessible. Check your system audio permissions.',
  'not-allowed': 'Microphone permission denied. Allow microphone access in browser settings.',
  network: 'Network error during speech recognition.',
  'bad-grammar': 'Could not process audio. Please try again.',
  'language-not-supported': 'Selected speech language is not supported.',
};

export function useSpeechRecognition(
  options: UseSpeechRecognitionOptions = {}
): UseSpeechRecognitionReturn {
  const { onLiveChange, onError } = options;

  const [state, setState] = useState<SpeechState>('idle');
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSupported] = useState(() => Boolean(getSpeechConstructor()));

  const recognitionRef = useRef<SpeechRec | null>(null);
  const finalTranscriptRef = useRef('');
  const interimTranscriptRef = useRef('');
  const intentionalStopRef = useRef<'none' | 'pause' | 'finish' | 'cancel'>('none');
  const onLiveChangeRef = useRef(onLiveChange);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onLiveChangeRef.current = onLiveChange;
  }, [onLiveChange]);

  useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);

  const emitLive = useCallback((finalText: string, interimText: string) => {
    const combined = [finalText, interimText].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    onLiveChangeRef.current?.(combined);
  }, []);

  const createAndStartRecognition = useCallback(() => {
    const SpeechRecognition = getSpeechConstructor();
    if (!SpeechRecognition) {
      const msg = 'Speech recognition is not supported in this browser.';
      setError(msg);
      setState('error');
      onErrorRef.current?.(msg);
      return;
    }

    if (recognitionRef.current) {
      try {
        intentionalStopRef.current = 'pause';
        recognitionRef.current.abort();
      } catch {
        /* ignore */
      }
      recognitionRef.current = null;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US';
    recognition.maxAlternatives = 1;
    intentionalStopRef.current = 'none';

    recognition.onstart = () => {
      setState('listening');
      setError(null);
    };

    recognition.onresult = (event) => {
      let finalChunk = '';
      let interimChunk = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const piece = result[0]?.transcript || '';
        if (result.isFinal) {
          finalChunk += piece;
        } else {
          interimChunk += piece;
        }
      }

      if (finalChunk.trim()) {
        finalTranscriptRef.current = [finalTranscriptRef.current, finalChunk.trim()]
          .filter(Boolean)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        setTranscript(finalTranscriptRef.current);
      }

      interimTranscriptRef.current = interimChunk.trim();
      setInterimTranscript(interimTranscriptRef.current);
      emitLive(finalTranscriptRef.current, interimTranscriptRef.current);
    };

    recognition.onend = () => {
      const stopReason = intentionalStopRef.current;
      if (interimTranscriptRef.current && stopReason !== 'cancel') {
        finalTranscriptRef.current = [finalTranscriptRef.current, interimTranscriptRef.current]
          .filter(Boolean)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        interimTranscriptRef.current = '';
        setTranscript(finalTranscriptRef.current);
        setInterimTranscript('');
        emitLive(finalTranscriptRef.current, '');
      }

      if (stopReason === 'pause') {
        setState('paused');
      } else if (stopReason === 'finish' || stopReason === 'cancel') {
        setState('idle');
      } else {
        // Browser ended recognition naturally (e.g. silence timeout) -> keep paused if we have text, else idle
        setState(finalTranscriptRef.current ? 'paused' : 'idle');
      }
    };

    recognition.onerror = (event) => {
      if (event.error === 'aborted' && intentionalStopRef.current !== 'none') {
        return;
      }
      const msg = ERROR_MESSAGES[event.error] || 'Voice input failed. Please try again.';
      setError(msg);
      setState('error');
      onErrorRef.current?.(msg);
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      const msg = 'Unable to start microphone. Please check browser permissions.';
      setError(msg);
      setState('error');
      onErrorRef.current?.(msg);
    }
  }, [emitLive]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          intentionalStopRef.current = 'cancel';
          recognitionRef.current.abort();
        } catch {
          /* ignore */
        }
      }
    };
  }, []);

  const start = useCallback(() => {
    finalTranscriptRef.current = '';
    interimTranscriptRef.current = '';
    setTranscript('');
    setInterimTranscript('');
    setError(null);
    createAndStartRecognition();
  }, [createAndStartRecognition]);

  const pause = useCallback(() => {
    if (!recognitionRef.current) return;
    intentionalStopRef.current = 'pause';
    try {
      recognitionRef.current.stop();
    } catch {
      setState('paused');
    }
  }, []);

  const resume = useCallback(() => {
    setError(null);
    createAndStartRecognition();
  }, [createAndStartRecognition]);

  const finish = useCallback(() => {
    intentionalStopRef.current = 'finish';
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        /* ignore */
      }
    }
    const finalCombined = [finalTranscriptRef.current, interimTranscriptRef.current]
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    finalTranscriptRef.current = '';
    interimTranscriptRef.current = '';
    setTranscript('');
    setInterimTranscript('');
    setState('idle');
    return finalCombined;
  }, []);

  const cancel = useCallback(() => {
    intentionalStopRef.current = 'cancel';
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        /* ignore */
      }
    }
    finalTranscriptRef.current = '';
    interimTranscriptRef.current = '';
    setTranscript('');
    setInterimTranscript('');
    setError(null);
    setState('idle');
  }, []);

  const reset = useCallback(() => {
    finalTranscriptRef.current = '';
    interimTranscriptRef.current = '';
    setTranscript('');
    setInterimTranscript('');
    setError(null);
    setState('idle');
  }, []);

  const liveText = [transcript, interimTranscript].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();

  return {
    isSupported,
    state,
    transcript,
    interimTranscript,
    liveText,
    error,
    start,
    pause,
    resume,
    finish,
    cancel,
    reset,
  };
}
