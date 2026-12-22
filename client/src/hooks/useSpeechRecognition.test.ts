import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_SESSION_MS,
  SILENCE_TIMEOUT_MS,
  appendDictation,
  isBraveBrowser,
  useSpeechRecognition,
} from './useSpeechRecognition.ts';
import {
  FakeSpeechRecognition,
  installFakeSpeechRecognition,
  removeSpeechRecognition,
} from '../test/fakeSpeechRecognition.ts';

function setOnline(value: boolean) {
  Object.defineProperty(navigator, 'onLine', { configurable: true, value });
}

function setSecureContext(value: boolean | undefined) {
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value });
}

describe('appendDictation', () => {
  it('returns trimmed dictation when existing text is empty', () => {
    expect(appendDictation('', '  hello world  ')).toBe('hello world');
  });

  it('appends with exactly one space when existing text has no trailing whitespace', () => {
    expect(appendDictation('Hello', '  world  ')).toBe('Hello world');
  });

  it('does not add an extra space when existing text already ends with whitespace', () => {
    expect(appendDictation('Hello ', 'world')).toBe('Hello world');
    expect(appendDictation('Hello\n', 'world')).toBe('Hello\nworld');
    expect(appendDictation('   ', 'world')).toBe('   world');
  });

  it('ignores empty and whitespace-only dictated text', () => {
    expect(appendDictation('Hello', '')).toBe('Hello');
    expect(appendDictation('Hello', '   ')).toBe('Hello');
    expect(appendDictation('', '   ')).toBe('');
  });
});

describe('useSpeechRecognition', () => {
  beforeEach(() => {
    installFakeSpeechRecognition();
    setOnline(true);
    setSecureContext(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    removeSpeechRecognition();
    Reflect.deleteProperty(navigator, 'brave');
    setOnline(true);
    setSecureContext(undefined);
  });

  it('reports unsupported when the API is missing or context is insecure', () => {
    removeSpeechRecognition();
    const { result, rerender } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange: vi.fn(), onError: vi.fn() }),
    );
    expect(result.current.supported).toBe(false);

    installFakeSpeechRecognition('webkitSpeechRecognition');
    rerender();
    expect(result.current.supported).toBe(true);

    setSecureContext(false);
    rerender();
    expect(result.current.supported).toBe(false);
  });

  it.each(['SpeechRecognition', 'webkitSpeechRecognition'] as const)(
    'reports unsupported in Brave even when %s exists',
    (apiName) => {
      removeSpeechRecognition();
      installFakeSpeechRecognition(apiName);
      expect(isBraveBrowser()).toBe(false);

      const { result, rerender } = renderHook(() =>
        useSpeechRecognition({ value: '', onChange: vi.fn(), onError: vi.fn() }),
      );
      expect(result.current.supported).toBe(true);

      Object.defineProperty(navigator, 'brave', { configurable: true, value: {} });
      expect(isBraveBrowser()).toBe(true);
      rerender();
      expect(result.current.supported).toBe(false);
    },
  );

  it('configures continuous=true and interimResults=true and starts listening', () => {
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange: vi.fn(), onError: vi.fn() }),
    );

    act(() => result.current.start());

    const rec = FakeSpeechRecognition.latest();
    expect(rec.continuous).toBe(true);
    expect(rec.interimResults).toBe(true);
    expect(rec.start).toHaveBeenCalledOnce();
    expect(result.current.status).toBe('listening');
  });

  it('appends only final results from resultIndex without duplicating or losing typed text', () => {
    const onChange = vi.fn();
    const { result, rerender } = renderHook(
      ({ value }) => useSpeechRecognition({ value, onChange, onError: vi.fn() }),
      { initialProps: { value: 'Draft:' } },
    );

    act(() => result.current.start());
    const rec = FakeSpeechRecognition.latest();

    act(() => {
      rec.emitResult([{ isFinal: false, transcript: 'ignoring interim' }], 0);
    });
    expect(onChange).not.toHaveBeenCalled();

    act(() => {
      rec.emitResult([{ isFinal: true, transcript: '   ' }], 0);
    });
    expect(onChange).not.toHaveBeenCalled();

    act(() => {
      rec.emitResult([{ isFinal: true, transcript: 'first phrase' }], 0);
    });
    expect(onChange).toHaveBeenLastCalledWith('Draft: first phrase');

    rerender({ value: 'Draft: first phrase' });
    act(() => {
      rec.emitResult(
        [
          { isFinal: true, transcript: 'first phrase' },
          { isFinal: true, transcript: 'second phrase' },
        ],
        1,
      );
    });
    expect(onChange).toHaveBeenLastCalledWith('Draft: first phrase second phrase');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('reads the latest value via ref and preserves consecutive results before rerender', () => {
    const onChange = vi.fn();
    const { result, rerender } = renderHook(
      ({ value }) => useSpeechRecognition({ value, onChange, onError: vi.fn() }),
      { initialProps: { value: 'Initial' } },
    );

    act(() => result.current.start());
    rerender({ value: 'Updated' });

    const rec = FakeSpeechRecognition.latest();
    act(() => {
      rec.emitResult([{ isFinal: true, transcript: 'one' }], 0);
      rec.emitResult(
        [
          { isFinal: true, transcript: 'one' },
          { isFinal: true, transcript: 'two' },
        ],
        1,
      );
    });

    expect(onChange).toHaveBeenNthCalledWith(1, 'Updated one');
    expect(onChange).toHaveBeenNthCalledWith(2, 'Updated one two');
  });

  it('calls recognition.stop() immediately on manual stop, ignores duplicate stops, keeps processing, and delivers late final results', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: 'Hello', onChange, onError: vi.fn() }),
    );

    act(() => result.current.start());
    const rec = FakeSpeechRecognition.latest();

    act(() => {
      vi.advanceTimersByTime(1_000);
      result.current.stop();
      result.current.stop();
    });
    expect(result.current.status).toBe('processing');
    expect(rec.stop).toHaveBeenCalledOnce();
    expect(rec.abort).not.toHaveBeenCalled();

    act(() => {
      rec.emitResult([{ isFinal: true, transcript: 'late words' }], 0);
      rec.emitEnd();
    });
    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('Hello late words');
    expect(result.current.status).toBe('idle');
  });

  it('starts the 8 s safety timer immediately when stop() is called', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange: vi.fn(), onError: vi.fn() }),
    );

    act(() => result.current.start());
    const rec = FakeSpeechRecognition.latest();

    act(() => result.current.stop());
    expect(result.current.status).toBe('processing');
    expect(rec.stop).toHaveBeenCalledOnce();
    expect(rec.abort).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(7_999);
    });
    expect(rec.abort).not.toHaveBeenCalled();
    expect(result.current.status).toBe('processing');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(rec.abort).toHaveBeenCalledOnce();
    expect(result.current.status).toBe('idle');
  });

  it('flushes pending interim once on end after manual stop without duplicating finalized text', () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: 'Hello', onChange, onError: vi.fn() }),
    );

    act(() => result.current.start());
    const rec = FakeSpeechRecognition.latest();
    act(() => {
      rec.emitResult([{ isFinal: false, transcript: 'trailing words' }], 0);
      result.current.stop();
    });
    expect(rec.stop).toHaveBeenCalledOnce();
    expect(result.current.status).toBe('processing');
    expect(onChange).not.toHaveBeenCalled();

    act(() => {
      rec.emitEnd();
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('Hello trailing words');
    expect(result.current.status).toBe('idle');
  });

  it('keeps processing after immediate Stop and preserves the final word whether resultIndex advances, skips, or re-emits', () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange, onError: vi.fn() }),
    );

    act(() => result.current.start());
    const rec = FakeSpeechRecognition.latest();

    // User speaks and clicks Stop immediately while the last word is still interim.
    act(() => {
      rec.emitResult(
        [
          { isFinal: true, transcript: 'hello' },
          { isFinal: false, transcript: 'world' },
        ],
        0,
      );
      result.current.stop();
    });
    expect(rec.stop).toHaveBeenCalledOnce();
    expect(result.current.status).toBe('processing');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('hello');

    // A result event whose resultIndex jumps past index 1 must not wipe pending interim 'world'
    // or drop index 1 if it becomes final, and re-emitting index 0 must not duplicate 'hello'.
    act(() => {
      rec.emitResult(
        [
          { isFinal: true, transcript: 'hello' },
          { isFinal: false, transcript: 'world' },
          { isFinal: false, transcript: 'today' },
        ],
        2,
      );
      // Empty trailing result event must not wipe pending interim.
      rec.emitResult([], 0);
      // Final results arrive after stop(), re-emitting index 0 and finalizing indices 1 & 2.
      rec.emitResult(
        [
          { isFinal: true, transcript: 'hello' },
          { isFinal: true, transcript: 'world' },
          { isFinal: true, transcript: 'today' },
        ],
        0,
      );
    });
    expect(result.current.status).toBe('processing');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith('hello world today');

    // onend fires after the final result and must not duplicate any words.
    act(() => {
      rec.emitEnd();
    });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith('hello world today');
    expect(result.current.status).toBe('idle');
  });

  it('appends an unfinalized last word when resultIndex skips over it before onend', () => {
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange, onError: vi.fn() }),
    );

    act(() => result.current.start());
    const rec = FakeSpeechRecognition.latest();

    act(() => {
      rec.emitResult(
        [
          { isFinal: true, transcript: 'remember' },
          { isFinal: false, transcript: 'this' },
        ],
        1,
      );
      // resultIndex skips index 1 while index 1 becomes final.
      rec.emitResult(
        [
          { isFinal: true, transcript: 'remember' },
          { isFinal: true, transcript: 'this' },
          { isFinal: true, transcript: 'word' },
        ],
        2,
      );
      result.current.stop();
      rec.emitEnd();
    });

    expect(onChange).toHaveBeenLastCalledWith('remember this word');
    expect(result.current.status).toBe('idle');
  });

  it('appends interim-only content once on end, clears interim when finalized, and never duplicates text', () => {
    // Interim-only tail is not shown while listening, then appended once on end.
    const onChange1 = vi.fn();
    const hook1 = renderHook(() =>
      useSpeechRecognition({ value: 'Hello', onChange: onChange1, onError: vi.fn() }),
    );
    act(() => hook1.result.current.start());
    const first = FakeSpeechRecognition.latest();
    act(() => {
      first.emitResult(
        [
          { isFinal: false, transcript: 'last few' },
          { isFinal: false, transcript: 'words' },
        ],
        0,
      );
    });
    expect(onChange1).not.toHaveBeenCalled();

    act(() => {
      first.emitEnd();
    });
    expect(onChange1).toHaveBeenCalledTimes(1);
    expect(onChange1).toHaveBeenCalledWith('Hello last few words');

    // Final result superseding an interim clears pending interim and does not duplicate on end.
    const onChange2 = vi.fn();
    const hook2 = renderHook(() =>
      useSpeechRecognition({ value: 'Hello', onChange: onChange2, onError: vi.fn() }),
    );
    act(() => hook2.result.current.start());
    const second = FakeSpeechRecognition.latest();
    act(() => {
      second.emitResult([{ isFinal: false, transcript: 'finalized text' }], 0);
      second.emitResult([{ isFinal: true, transcript: 'finalized text' }], 0);
      second.emitEnd();
    });
    expect(onChange2).toHaveBeenCalledTimes(1);
    expect(onChange2).toHaveBeenCalledWith('Hello finalized text');
  });

  it('flushes pending interim before restarting a new session', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: 'Start', onChange, onError: vi.fn() }),
    );

    act(() => result.current.start());
    const first = FakeSpeechRecognition.latest();
    act(() => {
      first.emitResult([{ isFinal: false, transcript: 'before pause' }], 0);
      vi.advanceTimersByTime(1_000);
      first.emitEnd();
    });

    expect(FakeSpeechRecognition.instances).toHaveLength(2);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('Start before pause');

    const second = FakeSpeechRecognition.latest();
    act(() => {
      second.emitResult([{ isFinal: true, transcript: 'after pause' }], 0);
    });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith('Start before pause after pause');
  });

  it('discards pending interim on abort, offline, unmount, and fatal errors', () => {
    const scenarios = ['abort', 'offline', 'unmount', 'error'] as const;
    for (const scenario of scenarios) {
      FakeSpeechRecognition.reset();
      const onChange = vi.fn();
      const { result, unmount } = renderHook(() =>
        useSpeechRecognition({ value: 'Keep', onChange, onError: vi.fn() }),
      );

      act(() => result.current.start());
      const rec = FakeSpeechRecognition.latest();
      act(() => {
        rec.emitResult([{ isFinal: false, transcript: 'discard me' }], 0);
      });

      if (scenario === 'abort') {
        act(() => result.current.abort());
      } else if (scenario === 'offline') {
        act(() => {
          window.dispatchEvent(new Event('offline'));
        });
      } else if (scenario === 'unmount') {
        unmount();
      } else {
        act(() => {
          rec.emitError('network');
          rec.emitEnd();
        });
      }

      expect(onChange).not.toHaveBeenCalled();
    }
  });

  it('stops gracefully after 15 s of silence and reports no-speech only if nothing was captured', () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange: vi.fn(), onError }),
    );

    act(() => result.current.start());
    const rec = FakeSpeechRecognition.latest();

    act(() => {
      vi.advanceTimersByTime(SILENCE_TIMEOUT_MS - 1);
    });
    expect(rec.stop).not.toHaveBeenCalled();
    expect(result.current.status).toBe('listening');

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(rec.stop).toHaveBeenCalledOnce();
    expect(rec.abort).not.toHaveBeenCalled();
    expect(result.current.status).toBe('processing');

    act(() => {
      rec.emitEnd();
    });
    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith("Didn't catch that. Try again.");
    expect(result.current.status).toBe('idle');
  });

  it('resets the silence timer on speechstart and onresult, and ends quietly if a result arrived', () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const onChange = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange, onError }),
    );

    act(() => result.current.start());
    const rec = FakeSpeechRecognition.latest();

    act(() => {
      vi.advanceTimersByTime(10_000);
      rec.emitSpeechStart();
      vi.advanceTimersByTime(10_000);
    });
    expect(rec.stop).not.toHaveBeenCalled();

    act(() => {
      rec.emitResult([{ isFinal: true, transcript: 'still talking' }], 0);
      vi.advanceTimersByTime(SILENCE_TIMEOUT_MS - 1);
    });
    expect(rec.stop).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(rec.stop).toHaveBeenCalledOnce();
    expect(result.current.status).toBe('processing');

    act(() => {
      rec.emitEnd();
    });
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
  });

  it('stops gracefully when the max session duration expires', () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange: vi.fn(), onError }),
    );

    act(() => result.current.start());
    const rec = FakeSpeechRecognition.latest();

    // Keep resetting the silence timer until just before max session expires.
    for (let elapsed = 0; elapsed < MAX_SESSION_MS - 10_000; elapsed += 10_000) {
      act(() => {
        vi.advanceTimersByTime(10_000);
        rec.emitSpeechStart();
      });
    }
    expect(rec.stop).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(rec.stop).toHaveBeenCalledOnce();
    expect(rec.abort).not.toHaveBeenCalled();
    expect(result.current.status).toBe('processing');

    act(() => {
      rec.emitEnd();
    });
    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
  });

  it('restarts on natural end within the silence window without flickering status or duplicating text', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: 'Start', onChange, onError }),
    );

    act(() => result.current.start());
    const first = FakeSpeechRecognition.latest();
    act(() => {
      first.emitResult([{ isFinal: true, transcript: 'hello' }], 0);
      vi.advanceTimersByTime(2_000);
      first.emitEnd();
    });

    expect(FakeSpeechRecognition.instances).toHaveLength(2);
    expect(result.current.status).toBe('listening');
    expect(onError).not.toHaveBeenCalled();

    const second = FakeSpeechRecognition.latest();
    expect(second).not.toBe(first);
    expect(second.continuous).toBe(true);
    expect(second.interimResults).toBe(true);
    expect(second.start).toHaveBeenCalledOnce();

    // Second session's resultIndex starts at 0 again and must not duplicate previous text.
    act(() => {
      second.emitResult([{ isFinal: true, transcript: 'world' }], 0);
    });
    expect(onChange).toHaveBeenNthCalledWith(1, 'Start hello');
    expect(onChange).toHaveBeenNthCalledWith(2, 'Start hello world');
  });

  it('treats no-speech as non-fatal within the silence window and reports it only when the window expires', () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange: vi.fn(), onError }),
    );

    act(() => result.current.start());
    const first = FakeSpeechRecognition.latest();

    act(() => {
      vi.advanceTimersByTime(8_000);
      first.emitError('no-speech');
      first.emitEnd();
    });

    expect(onError).not.toHaveBeenCalled();
    expect(result.current.status).toBe('listening');
    expect(FakeSpeechRecognition.instances).toHaveLength(2);

    const second = FakeSpeechRecognition.latest();
    // Silence timer was NOT reset by the restart, so 7 s more completes the 15 s window.
    act(() => {
      vi.advanceTimersByTime(7_000);
    });
    expect(second.stop).toHaveBeenCalledOnce();
    expect(result.current.status).toBe('processing');

    act(() => {
      second.emitEnd();
    });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith("Didn't catch that. Try again.");
    expect(result.current.status).toBe('idle');
  });

  it('guards against rapid empty restart loops and caps restarts per session', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange: vi.fn(), onError: vi.fn() }),
    );

    // Ends in < 300 ms with no result -> should not restart.
    act(() => result.current.start());
    act(() => {
      vi.advanceTimersByTime(200);
      FakeSpeechRecognition.latest().emitEnd();
    });
    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    expect(result.current.status).toBe('idle');

    // Cap restarts at 10 per session.
    FakeSpeechRecognition.reset();
    act(() => result.current.start());
    for (let i = 0; i < 12; i += 1) {
      act(() => {
        vi.advanceTimersByTime(500);
        FakeSpeechRecognition.latest().emitSpeechStart();
        FakeSpeechRecognition.latest().emitEnd();
      });
    }
    // 1 initial instance + 10 restarts = 11 total instances.
    expect(FakeSpeechRecognition.instances).toHaveLength(11);
    expect(result.current.status).toBe('idle');
  });

  it.each([
    ['not-allowed', 'Microphone access is blocked.'],
    ['service-not-allowed', 'Microphone access is blocked.'],
    ['audio-capture', 'No microphone found or it is in use.'],
    ['network', 'Speech recognition lost its connection. Check your network and try again.'],
    ['bad-grammar', 'Voice input failed. Please try again.'],
  ])('maps fatal %s error to a message, does not restart, resets to idle, and keeps the message after end', (code, expected) => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange: vi.fn(), onError }),
    );

    act(() => result.current.start());
    const rec = FakeSpeechRecognition.latest();

    act(() => {
      vi.advanceTimersByTime(1_000);
      rec.emitError(code);
      rec.emitEnd();
    });

    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(expected);
    expect(result.current.status).toBe('idle');

    // Starting a new session clears the previous speech error.
    act(() => result.current.start());
    expect(onError).toHaveBeenLastCalledWith('');
    expect(result.current.status).toBe('listening');
  });

  it('ignores aborted errors caused by abort() and does not restart', () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange: vi.fn(), onError }),
    );

    act(() => result.current.start());
    const rec = FakeSpeechRecognition.latest();
    rec.abort.mockImplementation(() => {
      rec.emitError('aborted');
      rec.emitEnd();
    });

    act(() => {
      vi.advanceTimersByTime(1_000);
      result.current.abort();
    });

    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    expect(rec.abort).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
    expect(result.current.status).toBe('idle');
    expect(result.current.abortedByCallerRef.current).toBe(true);
  });

  it('does not start when offline at start and reports an offline message', () => {
    setOnline(false);
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange: vi.fn(), onError }),
    );

    act(() => result.current.start());

    expect(FakeSpeechRecognition.instances).toHaveLength(0);
    expect(onError).toHaveBeenCalledWith('You appear to be offline.');
    expect(result.current.status).toBe('idle');
  });

  it('aborts, does not restart, and shows a single message when the offline event fires while listening', () => {
    vi.useFakeTimers();
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: 'Saved text', onChange: vi.fn(), onError }),
    );

    act(() => result.current.start());
    const rec = FakeSpeechRecognition.latest();
    rec.abort.mockImplementation(() => {
      rec.emitError('aborted');
      rec.emitEnd();
    });

    act(() => {
      vi.advanceTimersByTime(1_000);
      window.dispatchEvent(new Event('offline'));
    });

    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    expect(rec.abort).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith('Network connection lost. Any text recognized so far was kept.');
    expect(result.current.status).toBe('idle');
  });

  it('ignores double start while active and catches InvalidStateError from start()', () => {
    const onError = vi.fn();
    const { result } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange: vi.fn(), onError }),
    );

    act(() => {
      result.current.start();
      result.current.start();
    });
    expect(FakeSpeechRecognition.instances).toHaveLength(1);
    expect(FakeSpeechRecognition.latest().start).toHaveBeenCalledTimes(1);

    act(() => result.current.abort());

    class ThrowingSpeechRecognition extends FakeSpeechRecognition {
      override start = vi.fn(() => {
        throw new DOMException('Already started', 'InvalidStateError');
      });
    }
    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      writable: true,
      value: ThrowingSpeechRecognition,
    });
    const { result: result2 } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange: vi.fn(), onError }),
    );
    expect(() => {
      act(() => result2.current.start());
    }).not.toThrow();
    expect(FakeSpeechRecognition.latest().start).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
    expect(result2.current.status).toBe('idle');
  });

  it('aborts active recognition and clears all timers on unmount', () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() =>
      useSpeechRecognition({ value: '', onChange: vi.fn(), onError: vi.fn() }),
    );

    act(() => result.current.start());
    const rec = FakeSpeechRecognition.latest();
    expect(vi.getTimerCount()).toBe(2);

    unmount();
    expect(rec.abort).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});
