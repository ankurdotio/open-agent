import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { FlashcardAgent } from '../agent/flashcardAgent.js';
import { generateFlashcardValidators } from '../validators/flashcard.validators.js';
import { FlashcardController } from './flashcard.controller.js';

const validOutput = JSON.stringify({
  cards: [
    { front: 'What is SM-2?', back: 'A spaced-repetition algorithm.' },
    { front: 'What does ease factor change?', back: 'The length of future review intervals.' },
    { front: 'When is a card due?', back: 'On its scheduled review date.' },
  ],
});

class FakeRequest extends EventEmitter {
  body = { answer: 'An answer.' };
  aborted = false;
}

class FakeResponse extends EventEmitter {
  destroyed = false;
  writableEnded = false;
  statusCode = 200;
  status = vi.fn((code: number) => {
    this.statusCode = code;
    return this;
  });
  json = vi.fn((_body: unknown) => {
    this.writableEnded = true;
    this.emit('close');
    return this;
  });

  disconnect() {
    this.destroyed = true;
    this.emit('close');
  }
}

async function createRequest(): Promise<FakeRequest> {
  const req = new FakeRequest();
  await Promise.all(generateFlashcardValidators.map((validator) => validator.run(req as unknown as Request)));
  return req;
}

function createController(invoke: (input: unknown, options?: { signal?: AbortSignal }) => Promise<unknown>) {
  const agent = { invoke } as unknown as FlashcardAgent;
  return new FlashcardController(() => agent);
}

describe('FlashcardController generate cancellation', () => {
  it('aborts generation on premature response closure and does not write to the destroyed response', async () => {
    let capturedSignal: AbortSignal | undefined;
    const invoke = vi.fn((_input: unknown, options?: { signal?: AbortSignal }) => {
      capturedSignal = options?.signal;
      return new Promise<unknown>((_resolve, reject) => {
        const signal = options?.signal;
        if (!signal) {
          reject(new Error('Expected generation signal'));
          return;
        }
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    });
    const controller = createController(invoke);
    const req = await createRequest();
    const res = new FakeResponse();
    const generation = controller.generate(req as unknown as Request, res as unknown as Response, vi.fn());

    res.disconnect();
    await generation;

    expect(invoke).toHaveBeenCalledTimes(1);
    expect(capturedSignal?.aborted).toBe(true);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
    expect(req.listenerCount('aborted')).toBe(0);
    expect(res.listenerCount('close')).toBe(0);
  });

  it('aborts generation when the incoming request is aborted', async () => {
    let capturedSignal: AbortSignal | undefined;
    const invoke = vi.fn((_input: unknown, options?: { signal?: AbortSignal }) => {
      capturedSignal = options?.signal;
      return new Promise<unknown>((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true });
      });
    });
    const controller = createController(invoke);
    const req = await createRequest();
    const res = new FakeResponse();
    const generation = controller.generate(req as unknown as Request, res as unknown as Response, vi.fn());

    req.emit('aborted');
    await generation;

    expect(capturedSignal?.aborted).toBe(true);
    expect(res.json).not.toHaveBeenCalled();
  });

  it('does not treat a normally completed response as a client disconnect', async () => {
    let capturedSignal: AbortSignal | undefined;
    const invoke = vi.fn(async (_input: unknown, options?: { signal?: AbortSignal }) => {
      capturedSignal = options?.signal;
      return { messages: [{ content: validOutput }] };
    });
    const controller = createController(invoke);
    const req = await createRequest();
    const res = new FakeResponse();

    await controller.generate(req as unknown as Request, res as unknown as Response, vi.fn());

    expect(capturedSignal?.aborted).toBe(false);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      message: 'Flashcard drafts generated',
      data: { cards: JSON.parse(validOutput).cards },
    });
    expect(req.listenerCount('aborted')).toBe(0);
    expect(res.listenerCount('close')).toBe(0);
  });
});
