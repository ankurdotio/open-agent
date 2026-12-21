import { useCallback, useEffect, useRef, useState } from 'react';

export type SpeechRecognitionStatus = 'idle' | 'listening' | 'processing';

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly 0?: { readonly transcript: string };
}

interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  readonly error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  onspeechstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

type SpeechWindow = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

type UseSpeechRecognitionOptions = {
  value: string;
  onChange: (value: string) => void;
  onError: (message: string) => void;
};

const STOP_TIMEOUT_MS = 8_000;
export const TAIL_GRACE_MS = 1000;
export const SILENCE_TIMEOUT_MS = 15_000;
export const MAX_SESSION_MS = 120_000;
const MIN_RESTART_DURATION_MS = 300;
const MAX_RESTARTS = 10;

export function appendDictation(existing: string, dictated: string): string {
  const trimmed = dictated.trim();
  if (!trimmed) return existing;
  if (!existing || /\s$/.test(existing)) return `${existing}${trimmed}`;
  return `${existing} ${trimmed}`;
}

// Brave exposes SpeechRecognition without a backing speech service, so voice input always fails there.
export function isBraveBrowser(): boolean {
  return typeof navigator !== 'undefined' && 'brave' in navigator;
}

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === 'undefined' || window.isSecureContext === false || isBraveBrowser()) {
    return null;
  }
  const speechWindow = window as SpeechWindow;
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

function getSpeechErrorMessage(error: string): string {
  switch (error) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone access is blocked.';
    case 'audio-capture':
      return 'No microphone found or it is in use.';
    case 'no-speech':
      return "Didn't catch that. Try again.";
    case 'network':
      return 'Speech recognition lost its connection. Check your network and try again.';
    default:
      return 'Voice input failed. Please try again.';
  }
}

function isInvalidStateError(reason: unknown): boolean {
  return (reason instanceof DOMException || reason instanceof Error) && reason.name === 'InvalidStateError';
}

export function useSpeechRecognition({ value, onChange, onError }: UseSpeechRecognitionOptions) {
  const [status, setStatusState] = useState<SpeechRecognitionStatus>('idle');
  const supported = getSpeechRecognitionConstructor() !== null;

  const statusRef = useRef<SpeechRecognitionStatus>('idle');
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onErrorRef = useRef(onError);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const stopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const graceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const maxSessionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const offlineListenerRef = useRef<(() => void) | null>(null);
  const pendingInterimRef = useRef('');
  const sessionActiveRef = useRef(false);
  const silenceExpiredRef = useRef(false);
  const maxSessionExpiredRef = useRef(false);
  const fatalErrorRef = useRef(false);
  const abortedByUsRef = useRef(false);
  const abortedByCallerRef = useRef(false);
  const errorReportedRef = useRef(false);
  const hasSpeechErrorRef = useRef(false);
  const hasResultInSessionRef = useRef(false);
  const instanceProducedResultRef = useRef(false);
  const instanceStartedAtRef = useRef(0);
  const restartsRef = useRef(0);

  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  useEffect(() => {
    onChangeRef.current = onChange;
    onErrorRef.current = onError;
  }, [onChange, onError]);

  const setStatus = useCallback((next: SpeechRecognitionStatus) => {
    statusRef.current = next;
    setStatusState(next);
  }, []);

  const reportError = useCallback((message: string) => {
    hasSpeechErrorRef.current = true;
    onErrorRef.current(message);
  }, []);

  const clearStopTimer = useCallback(() => {
    if (stopTimerRef.current !== null) {
      clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
  }, []);

  const clearGraceTimer = useCallback(() => {
    if (graceTimerRef.current !== null) {
      clearTimeout(graceTimerRef.current);
      graceTimerRef.current = null;
    }
  }, []);

  const clearSessionTimers = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (maxSessionTimerRef.current !== null) {
      clearTimeout(maxSessionTimerRef.current);
      maxSessionTimerRef.current = null;
    }
  }, []);

  const clearAllTimers = useCallback(() => {
    clearGraceTimer();
    clearStopTimer();
    clearSessionTimers();
  }, [clearGraceTimer, clearSessionTimers, clearStopTimer]);

  const flushPendingInterim = useCallback(() => {
    const pending = pendingInterimRef.current.trim();
    pendingInterimRef.current = '';
    if (!pending) return;
    const next = appendDictation(valueRef.current, pending);
    if (next !== valueRef.current) {
      hasResultInSessionRef.current = true;
      valueRef.current = next;
      onChangeRef.current(next);
    }
  }, []);

  const removeOfflineListener = useCallback(() => {
    if (offlineListenerRef.current && typeof window !== 'undefined') {
      window.removeEventListener('offline', offlineListenerRef.current);
    }
    offlineListenerRef.current = null;
  }, []);

  const detachRecognition = useCallback((recognition: SpeechRecognitionLike) => {
    recognition.onspeechstart = null;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
  }, []);

  const cleanupSession = useCallback(() => {
    clearAllTimers();
    removeOfflineListener();
    recognitionRef.current = null;
    sessionActiveRef.current = false;
    silenceExpiredRef.current = false;
    maxSessionExpiredRef.current = false;
    fatalErrorRef.current = false;
    abortedByUsRef.current = false;
    hasResultInSessionRef.current = false;
    instanceProducedResultRef.current = false;
    pendingInterimRef.current = '';
    restartsRef.current = 0;
  }, [clearAllTimers, removeOfflineListener]);

  const abortSession = useCallback(
    (byCaller: boolean) => {
      const recognition = recognitionRef.current;
      const hadActiveSession = recognition !== null || statusRef.current !== 'idle';
      clearAllTimers();
      removeOfflineListener();
      sessionActiveRef.current = false;
      pendingInterimRef.current = '';

      if (byCaller && hadActiveSession) {
        abortedByCallerRef.current = true;
      }

      if (recognition) {
        abortedByUsRef.current = true;
        recognitionRef.current = null;
        detachRecognition(recognition);
        try {
          recognition.abort();
        } catch {
          // Ignore errors thrown when aborting an already-stopped instance.
        }
      }

      silenceExpiredRef.current = false;
      maxSessionExpiredRef.current = false;
      fatalErrorRef.current = false;
      abortedByUsRef.current = false;
      errorReportedRef.current = false;
      hasSpeechErrorRef.current = false;
      hasResultInSessionRef.current = false;
      instanceProducedResultRef.current = false;
      restartsRef.current = 0;
      if (statusRef.current !== 'idle') setStatus('idle');
    },
    [clearAllTimers, detachRecognition, removeOfflineListener, setStatus],
  );

  const abort = useCallback(() => {
    abortSession(true);
  }, [abortSession]);

  const stopGracefully = useCallback(
    (withGrace: boolean) => {
      const recognition = recognitionRef.current;
      if (statusRef.current !== 'listening' || !recognition) return;

      sessionActiveRef.current = false;
      clearSessionTimers();
      setStatus('processing');

      const abortAfterStop = () => {
        const shouldReportNoSpeech =
          silenceExpiredRef.current && !hasResultInSessionRef.current && !errorReportedRef.current;
        abortSession(false);
        if (shouldReportNoSpeech) reportError(getSpeechErrorMessage('no-speech'));
      };

      const callRealStop = () => {
        if (recognitionRef.current !== recognition || statusRef.current !== 'processing') return;
        clearStopTimer();
        stopTimerRef.current = setTimeout(() => {
          if (statusRef.current === 'processing') abortAfterStop();
        }, STOP_TIMEOUT_MS);

        try {
          recognition.stop();
        } catch {
          abortAfterStop();
        }
      };

      if (withGrace) {
        clearGraceTimer();
        graceTimerRef.current = setTimeout(() => {
          graceTimerRef.current = null;
          callRealStop();
        }, TAIL_GRACE_MS);
      } else {
        callRealStop();
      }
    },
    [abortSession, clearGraceTimer, clearSessionTimers, clearStopTimer, reportError, setStatus],
  );

  const stop = useCallback(() => {
    stopGracefully(true);
  }, [stopGracefully]);

  const resetSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current !== null) clearTimeout(silenceTimerRef.current);
    if (!sessionActiveRef.current) return;
    silenceTimerRef.current = setTimeout(() => {
      if (!sessionActiveRef.current || statusRef.current !== 'listening') return;
      silenceExpiredRef.current = true;
      stopGracefully(false);
    }, SILENCE_TIMEOUT_MS);
  }, [stopGracefully]);

  const startInstance = useCallback(
    (SpeechRecognitionCtor: SpeechRecognitionConstructor) => {
      const recognition = new SpeechRecognitionCtor();
      recognition.continuous = true;
      recognition.interimResults = true;
      instanceProducedResultRef.current = false;
      pendingInterimRef.current = '';
      instanceStartedAtRef.current = Date.now();
      recognitionRef.current = recognition;

      recognition.onspeechstart = () => {
        if (recognitionRef.current !== recognition || !sessionActiveRef.current) return;
        resetSilenceTimer();
      };

      recognition.onresult = (event) => {
        if (recognitionRef.current !== recognition || abortedByUsRef.current) return;
        if (sessionActiveRef.current && statusRef.current === 'listening') resetSilenceTimer();

        let next = valueRef.current;
        let interimText = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          if (!result) continue;
          const transcript = result[0]?.transcript ?? '';
          if (result.isFinal) {
            next = appendDictation(next, transcript);
          } else {
            interimText = appendDictation(interimText, transcript);
          }
        }

        pendingInterimRef.current = interimText;

        if (next !== valueRef.current) {
          hasResultInSessionRef.current = true;
          instanceProducedResultRef.current = true;
          valueRef.current = next;
          onChangeRef.current(next);
        }
      };

      recognition.onerror = (event) => {
        if (recognitionRef.current !== recognition) return;
        if (event.error === 'aborted' && abortedByUsRef.current) return;

        if (event.error === 'no-speech') {
          // Chrome emits no-speech after ~8 s of silence; keep listening while our silence window is open.
          if (sessionActiveRef.current && !silenceExpiredRef.current && !maxSessionExpiredRef.current) {
            return;
          }
          clearAllTimers();
          removeOfflineListener();
          pendingInterimRef.current = '';
          if (silenceExpiredRef.current && !hasResultInSessionRef.current && !errorReportedRef.current) {
            errorReportedRef.current = true;
            reportError(getSpeechErrorMessage('no-speech'));
          }
          setStatus('idle');
          return;
        }

        fatalErrorRef.current = true;
        sessionActiveRef.current = false;
        pendingInterimRef.current = '';
        clearAllTimers();
        removeOfflineListener();
        if (!errorReportedRef.current) {
          errorReportedRef.current = true;
          reportError(getSpeechErrorMessage(event.error));
        }
        setStatus('idle');
      };

      recognition.onend = () => {
        if (recognitionRef.current !== recognition) return;
        clearGraceTimer();
        clearStopTimer();

        const shouldRestart =
          sessionActiveRef.current &&
          !abortedByUsRef.current &&
          !fatalErrorRef.current &&
          !silenceExpiredRef.current &&
          !maxSessionExpiredRef.current &&
          statusRef.current === 'listening' &&
          (typeof navigator === 'undefined' || navigator.onLine !== false);

        if (shouldRestart) {
          const duration = Date.now() - instanceStartedAtRef.current;
          const tooShort = duration < MIN_RESTART_DURATION_MS && !instanceProducedResultRef.current;
          if (!tooShort && restartsRef.current < MAX_RESTARTS) {
            flushPendingInterim();
            restartsRef.current += 1;
            startInstance(SpeechRecognitionCtor);
            return;
          }
        }

        if (!fatalErrorRef.current && !abortedByUsRef.current) {
          flushPendingInterim();
        }
        const shouldReportNoSpeech =
          silenceExpiredRef.current && !hasResultInSessionRef.current && !errorReportedRef.current;
        cleanupSession();
        setStatus('idle');
        if (shouldReportNoSpeech) {
          errorReportedRef.current = true;
          reportError(getSpeechErrorMessage('no-speech'));
        }
      };

      try {
        setStatus('listening');
        recognition.start();
      } catch (reason) {
        cleanupSession();
        setStatus('idle');
        if (!isInvalidStateError(reason)) {
          reportError('Voice input failed. Please try again.');
        }
      }
    },
    [
      cleanupSession,
      clearAllTimers,
      clearGraceTimer,
      clearStopTimer,
      flushPendingInterim,
      removeOfflineListener,
      reportError,
      resetSilenceTimer,
      setStatus,
    ],
  );

  const start = useCallback(() => {
    if (statusRef.current !== 'idle') return;
    const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
    if (!SpeechRecognitionCtor) return;

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      reportError('You appear to be offline.');
      return;
    }

    if (hasSpeechErrorRef.current) {
      hasSpeechErrorRef.current = false;
      onErrorRef.current('');
    }

    sessionActiveRef.current = true;
    silenceExpiredRef.current = false;
    maxSessionExpiredRef.current = false;
    fatalErrorRef.current = false;
    abortedByUsRef.current = false;
    abortedByCallerRef.current = false;
    errorReportedRef.current = false;
    hasResultInSessionRef.current = false;
    instanceProducedResultRef.current = false;
    restartsRef.current = 0;

    const handleOffline = () => {
      if (statusRef.current === 'idle') return;
      errorReportedRef.current = true;
      reportError('Network connection lost. Any text recognized so far was kept.');
      abortSession(false);
    };

    offlineListenerRef.current = handleOffline;
    window.addEventListener('offline', handleOffline);

    resetSilenceTimer();
    maxSessionTimerRef.current = setTimeout(() => {
      if (!sessionActiveRef.current || statusRef.current !== 'listening') return;
      maxSessionExpiredRef.current = true;
      stopGracefully(false);
    }, MAX_SESSION_MS);

    startInstance(SpeechRecognitionCtor);
  }, [abortSession, reportError, resetSilenceTimer, startInstance, stopGracefully]);

  useEffect(() => () => {
    abort();
  }, [abort]);

  return { supported, status, start, stop, abort, abortedByCallerRef };
}
