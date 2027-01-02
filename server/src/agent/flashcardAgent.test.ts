import { AIMessage } from '@langchain/core/messages';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScriptedModel } from '../test/scriptedModel.js';
import {
  FLASHCARD_MODEL_TIMEOUT_MS,
  buildFlashcardAgent,
  generateFlashcards,
} from './flashcardAgent.js';

const validCards = [
  { front: 'What is SM-2?', back: 'An algorithm for spaced repetition.' },
  { front: 'What does ease factor affect?', back: 'The growth of later review intervals.' },
  { front: 'When is a card due?', back: 'At its scheduled review date.' },
];
const validOutput = JSON.stringify({ cards: validCards });

describe('flashcard generation', () => {
  afterEach(() => vi.restoreAllMocks());

  it('returns strictly validated drafts without binding tools', async () => {
    const model = new ScriptedModel([new AIMessage(validOutput)]);
    const bindTools = vi.spyOn(model, 'bindTools');

    const result = await generateFlashcards(buildFlashcardAgent(model), 'Spaced repetition helps recall.');

    expect(result).toHaveLength(3);
    expect(result[0]).toEqual({ front: 'What is SM-2?', back: 'An algorithm for spaced repetition.' });
    expect(bindTools).toHaveBeenCalledWith([], { tool_choice: undefined });
  });

  it('retries invalid output exactly once and returns the valid second response', async () => {
    const model = new ScriptedModel([
      new AIMessage('not JSON'),
      new AIMessage(validOutput),
    ]);

    await expect(generateFlashcards(buildFlashcardAgent(model), 'An answer')).resolves.toHaveLength(3);
    expect(model.calls).toHaveLength(2);
  });

  it('accepts the maximum supported card count', async () => {
    const cards = Array.from({ length: 10 }, (_, index) => ({
      front: `Question ${index}`,
      back: `Answer ${index}`,
    }));
    const model = new ScriptedModel([new AIMessage(JSON.stringify({ cards }))]);

    await expect(generateFlashcards(buildFlashcardAgent(model), 'An answer')).resolves.toHaveLength(10);
  });

  it.each([
    JSON.stringify({ cards: [{ front: '', back: 'answer' }, ...validCards.slice(1)] }),
    JSON.stringify({ cards: [{ front: 'x'.repeat(301), back: 'answer' }, ...validCards.slice(1)] }),
    JSON.stringify({ cards: [{ front: 'question', back: 'x'.repeat(1_001) }, ...validCards.slice(1)] }),
    JSON.stringify({ cards: [{ front: 'one', back: 'two' }] }),
    JSON.stringify({
      cards: [
        ...validCards,
        { front: 'four', back: 'four' },
        { front: 'five', back: 'five' },
        { front: 'six', back: 'six' },
        { front: 'seven', back: 'seven' },
        { front: 'eight', back: 'eight' },
        { front: 'nine', back: 'nine' },
        { front: 'ten', back: 'ten' },
        { front: 'eleven', back: 'eleven' },
      ],
    }),
    JSON.stringify({ cards: validCards, unexpected: true }),
  ])('rejects invalid output after the single retry', async (invalidOutput) => {
    const model = new ScriptedModel([
      new AIMessage(invalidOutput),
      new AIMessage(invalidOutput),
      new AIMessage(validOutput),
    ]);

    await expect(generateFlashcards(buildFlashcardAgent(model), 'An answer')).rejects.toThrow(
      'The flashcard model returned invalid output after one retry',
    );
    expect(model.calls).toHaveLength(2);
  });

  it('does not retry provider errors', async () => {
    const model = new ScriptedModel([]);

    await expect(generateFlashcards(buildFlashcardAgent(model), 'An answer')).rejects.toThrow(
      'ScriptedModel has no response left',
    );
    expect(model.calls).toHaveLength(1);
  });

  it('passes caller cancellation to the model and does not retry after cancellation', async () => {
    let capturedSignal: AbortSignal | undefined;
    let resolveStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve;
    });
    const model = new ScriptedModel([new AIMessage(validOutput)]);
    const generate = vi.spyOn(model, '_generate').mockImplementation(async (_messages, options) => {
      capturedSignal = options.signal;
      resolveStarted();
      return new Promise((_resolve, reject) => {
        const signal = options.signal;
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const callerController = new AbortController();
    const generation = generateFlashcards(buildFlashcardAgent(model), 'An answer', callerController.signal);

    await started;
    callerController.abort();

    await expect(generation).rejects.toMatchObject({ name: 'AbortError' });
    expect(capturedSignal).toBeDefined();
    expect(capturedSignal?.aborted).toBe(true);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('enforces the model-call timeout', async () => {
    const timeoutController = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutController.signal);
    let resolveStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      resolveStarted = resolve;
    });
    const model = new ScriptedModel(
      [new AIMessage(validOutput)],
      async () => {
        resolveStarted();
        await new Promise<void>(() => undefined);
      },
    );
    const generate = vi.spyOn(model, '_generate');
    const generation = generateFlashcards(buildFlashcardAgent(model), 'An answer');

    await started;
    timeoutController.abort(new DOMException('The operation timed out', 'TimeoutError'));

    await expect(generation).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(model.calls).toHaveLength(1);
    expect(generate.mock.calls[0]?.[1]?.signal).toBeDefined();
    expect(FLASHCARD_MODEL_TIMEOUT_MS).toBe(30_000);
  });
});
