import { vi } from 'vitest';

type FakeResult = {
  isFinal: boolean;
  transcript: string;
};

type FakeResultEvent = {
  resultIndex: number;
  results: Array<{ isFinal: boolean; 0: { transcript: string } }>;
};

type FakeErrorEvent = {
  error: string;
};

export class FakeSpeechRecognition {
  static instances: FakeSpeechRecognition[] = [];

  continuous = false;
  interimResults = false;
  onspeechstart: (() => void) | null = null;
  onresult: ((event: FakeResultEvent) => void) | null = null;
  onerror: ((event: FakeErrorEvent) => void) | null = null;
  onend: (() => void) | null = null;

  start = vi.fn<() => void>();
  stop = vi.fn<() => void>();
  abort = vi.fn<() => void>();

  constructor() {
    FakeSpeechRecognition.instances.push(this);
  }

  static reset() {
    FakeSpeechRecognition.instances = [];
  }

  static latest(): FakeSpeechRecognition {
    const instance = FakeSpeechRecognition.instances.at(-1);
    if (!instance) throw new Error('Expected a FakeSpeechRecognition instance to be created.');
    return instance;
  }

  emitSpeechStart() {
    this.onspeechstart?.();
  }

  emitResult(results: FakeResult[], resultIndex = 0) {
    this.onresult?.({
      resultIndex,
      results: results.map((item) => ({
        isFinal: item.isFinal,
        0: { transcript: item.transcript },
      })),
    });
  }

  emitError(error: string) {
    this.onerror?.({ error });
  }

  emitEnd() {
    this.onend?.();
  }
}

export function installFakeSpeechRecognition(
  key: 'SpeechRecognition' | 'webkitSpeechRecognition' = 'SpeechRecognition',
) {
  FakeSpeechRecognition.reset();
  Object.defineProperty(window, key, {
    configurable: true,
    writable: true,
    value: FakeSpeechRecognition,
  });
}

export function removeSpeechRecognition() {
  Reflect.deleteProperty(window, 'SpeechRecognition');
  Reflect.deleteProperty(window, 'webkitSpeechRecognition');
}
