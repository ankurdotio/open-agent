import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFlashcards,
  deleteFlashcard,
  fetchDueFlashcards,
  generateFlashcardDrafts,
  getFlashcard,
  listFlashcards,
  submitFlashcardReview,
  updateFlashcard,
} from './flashcards.ts';
import { setAccessToken } from './client.ts';

function success(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, message: 'ok', data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('flashcard API', () => {
  beforeEach(() => {
    setAccessToken('test-token');
  });

  afterEach(() => {
    setAccessToken(null);
    vi.unstubAllGlobals();
  });

  it('uses the authenticated flashcard routes and exact request contracts', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(success({ cards: [
        { front: 'Question 1', back: 'Answer 1' },
        { front: 'Question 2', back: 'Answer 2' },
        { front: 'Question 3', back: 'Answer 3' },
      ] }))
      .mockResolvedValueOnce(success({ cards: [] }, 201))
      .mockResolvedValueOnce(success({ cards: [] }))
      .mockResolvedValueOnce(success({ cards: [] }))
      .mockResolvedValueOnce(success({ card: { id: 'card-1' } }))
      .mockResolvedValueOnce(success({ card: { id: 'card-1' } }))
      .mockResolvedValueOnce(success({ card: { id: 'card-1' } }))
      .mockResolvedValueOnce(success({ card: { id: 'card-1' } }));
    vi.stubGlobal('fetch', fetchMock);

    await generateFlashcardDrafts('Source answer');
    await createFlashcards([{ front: ' Question ', back: ' Answer ' }]);
    await listFlashcards();
    await fetchDueFlashcards();
    await getFlashcard('card-1');
    await updateFlashcard('card-1', { front: ' Updated ' });
    await deleteFlashcard('card-1');
    await submitFlashcardReview('card-1', 'good', 4);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      '/api/flashcards/generate',
      '/api/flashcards',
      '/api/flashcards',
      '/api/flashcards/due?limit=100',
      '/api/flashcards/card-1',
      '/api/flashcards/card-1',
      '/api/flashcards/card-1',
      '/api/flashcards/card-1/review',
    ]);
    const generation = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(generation.method).toBe('POST');
    expect(JSON.parse(generation.body as string)).toEqual({ answer: 'Source answer' });

    const create = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(create.method).toBe('POST');
    expect(JSON.parse(create.body as string)).toEqual({
      cards: [{ front: 'Question', back: 'Answer' }],
    });

    const update = fetchMock.mock.calls[5]?.[1] as RequestInit;
    expect(update.method).toBe('PATCH');
    expect(JSON.parse(update.body as string)).toEqual({ front: 'Updated' });

    const review = fetchMock.mock.calls[7]?.[1] as RequestInit;
    expect(review.method).toBe('POST');
    expect(JSON.parse(review.body as string)).toEqual({ rating: 'good', version: 4 });
    expect(JSON.parse(review.body as string)).not.toHaveProperty('reviewedAt');
    expect(JSON.parse(review.body as string)).not.toHaveProperty('userId');
    expect((generation.headers as Headers).get('Authorization')).toBe('Bearer test-token');
  });

  it('rejects invalid content and batch sizes before making a save request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(createFlashcards([])).rejects.toThrow('Save between 1 and 10 flashcards');
    await expect(createFlashcards([{ front: ' ', back: 'Answer' }])).rejects.toThrow('front must be');
    await expect(createFlashcards([{ front: 'Question', back: 'x'.repeat(1_001) }])).rejects.toThrow('back must be');

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('preserves API conflict information for stale ratings and quota limits', async () => {
    const conflict = (message: string) => new Response(JSON.stringify({
      success: false,
      message,
      error: { code: 'CONFLICT', details: [] },
    }), {
      status: 409,
      headers: { 'Content-Type': 'application/json' },
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(conflict('Flashcard has changed; refresh before reviewing'))
      .mockResolvedValueOnce(conflict('A user may save at most 1,000 flashcards'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(submitFlashcardReview('card-1', 'again', 1))
      .rejects.toMatchObject({ status: 409, message: 'Flashcard has changed; refresh before reviewing' });
    await expect(createFlashcards([{ front: 'Q', back: 'A' }]))
      .rejects.toMatchObject({ status: 409, message: 'A user may save at most 1,000 flashcards' });
  });
});
