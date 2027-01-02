import { request } from './client.ts';

export type FlashcardDraft = {
  front: string;
  back: string;
};

export type FlashcardRating = 'again' | 'hard' | 'good' | 'easy';

export type Flashcard = FlashcardDraft & {
  id: string;
  reviewCount: number;
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
  dueAt: string;
  lastReviewedAt?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export const MAX_FLASHCARD_BATCH_SIZE = 10;
export const MAX_FLASHCARD_FRONT_LENGTH = 300;
export const MAX_FLASHCARD_BACK_LENGTH = 1_000;
export const MAX_DUE_FLASHCARD_LIMIT = 100;

export function validateFlashcardDrafts(cards: readonly FlashcardDraft[]): string | null {
  if (cards.length < 1 || cards.length > MAX_FLASHCARD_BATCH_SIZE) {
    return 'Save between 1 and 10 flashcards at a time.';
  }

  for (const [index, card] of cards.entries()) {
    if (!card.front.trim() || card.front.trim().length > MAX_FLASHCARD_FRONT_LENGTH) {
      return `Card ${index + 1} front must be 1–${MAX_FLASHCARD_FRONT_LENGTH} characters.`;
    }
    if (!card.back.trim() || card.back.trim().length > MAX_FLASHCARD_BACK_LENGTH) {
      return `Card ${index + 1} back must be 1–${MAX_FLASHCARD_BACK_LENGTH} characters.`;
    }
  }

  return null;
}

function signalOption(signal?: AbortSignal): Pick<RequestInit, 'signal'> {
  return signal ? { signal } : {};
}

export async function generateFlashcardDrafts(answer: string, signal?: AbortSignal): Promise<FlashcardDraft[]> {
  const result = await request<{ cards: FlashcardDraft[] }>('/flashcards/generate', {
    method: 'POST',
    body: JSON.stringify({ answer }),
    ...signalOption(signal),
  });
  return result.cards;
}

export async function createFlashcards(cards: readonly FlashcardDraft[]): Promise<Flashcard[]> {
  const validationError = validateFlashcardDrafts(cards);
  if (validationError) throw new Error(validationError);

  const normalizedCards = cards.map(({ front, back }) => ({
    front: front.trim(),
    back: back.trim(),
  }));
  const result = await request<{ cards: Flashcard[] }>('/flashcards', {
    method: 'POST',
    body: JSON.stringify({ cards: normalizedCards }),
  });
  return result.cards;
}

export async function listFlashcards(signal?: AbortSignal): Promise<Flashcard[]> {
  const result = await request<{ cards: Flashcard[] }>('/flashcards', signalOption(signal));
  return result.cards;
}

export async function fetchDueFlashcards(
  limit = MAX_DUE_FLASHCARD_LIMIT,
  signal?: AbortSignal,
): Promise<Flashcard[]> {
  const result = await request<{ cards: Flashcard[] }>(
    `/flashcards/due?limit=${encodeURIComponent(String(limit))}`,
    signalOption(signal),
  );
  return result.cards;
}

export async function getFlashcard(cardId: string, signal?: AbortSignal): Promise<Flashcard> {
  const result = await request<{ card: Flashcard }>(
    `/flashcards/${encodeURIComponent(cardId)}`,
    signalOption(signal),
  );
  return result.card;
}

export async function updateFlashcard(
  cardId: string,
  content: Partial<FlashcardDraft>,
): Promise<Flashcard> {
  const normalizedContent = {
    ...(content.front === undefined ? {} : { front: content.front.trim() }),
    ...(content.back === undefined ? {} : { back: content.back.trim() }),
  };
  const result = await request<{ card: Flashcard }>(
    `/flashcards/${encodeURIComponent(cardId)}`,
    { method: 'PATCH', body: JSON.stringify(normalizedContent) },
  );
  return result.card;
}

export async function deleteFlashcard(cardId: string): Promise<Flashcard> {
  const result = await request<{ card: Flashcard }>(
    `/flashcards/${encodeURIComponent(cardId)}`,
    { method: 'DELETE' },
  );
  return result.card;
}

export async function submitFlashcardReview(
  cardId: string,
  rating: FlashcardRating,
  version: number,
): Promise<Flashcard> {
  const result = await request<{ card: Flashcard }>(
    `/flashcards/${encodeURIComponent(cardId)}/review`,
    { method: 'POST', body: JSON.stringify({ rating, version }) },
  );
  return result.card;
}
