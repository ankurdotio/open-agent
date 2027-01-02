import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import {
  fetchDueFlashcards,
  MAX_DUE_FLASHCARD_LIMIT,
  submitFlashcardReview,
} from '../api/flashcards.ts';
import type { Flashcard, FlashcardRating } from '../api/flashcards.ts';
import { ThemeToggle } from '../components/ThemeToggle.tsx';

const RATINGS: { value: FlashcardRating; label: string }[] = [
  { value: 'again', label: 'Again' },
  { value: 'hard', label: 'Hard' },
  { value: 'good', label: 'Good' },
  { value: 'easy', label: 'Easy' },
];

function errorMessage(reason: unknown): string {
  if (reason instanceof ApiError && reason.status === 409) {
    return 'This flashcard changed in another session. Refresh the due cards before reviewing it.';
  }
  return reason instanceof Error ? reason.message : 'Unable to review this flashcard. Please try again.';
}

function reviewErrorMessage(reason: unknown): string {
  if (reason instanceof ApiError && reason.status === 404) {
    return 'This flashcard is no longer available. Refresh your review queue.';
  }
  return errorMessage(reason);
}

export function ReviewPage() {
  const [cards, setCards] = useState<Flashcard[]>([]);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [rating, setRating] = useState<FlashcardRating | null>(null);
  const [loading, setLoading] = useState(true);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState('');
  const [staleReview, setStaleReview] = useState(false);
  const requestRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const ratingInFlightRef = useRef(false);
  const refreshInFlightRef = useRef(false);
  const focusNextCardRef = useRef(false);
  const focusBackAfterRevealRef = useRef(false);
  const focusCompletedHeadingRef = useRef(false);
  const cardHeadingRef = useRef<HTMLHeadingElement>(null);
  const backHeadingRef = useRef<HTMLHeadingElement>(null);
  const staleRefreshRef = useRef<HTMLButtonElement>(null);
  const completedHeadingRef = useRef<HTMLHeadingElement>(null);
  const currentCard = cards[index];

  const loadDueCards = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoading(true);
    setError('');
    try {
      const dueCards = await fetchDueFlashcards(MAX_DUE_FLASHCARD_LIMIT, controller.signal);
      if (!mountedRef.current || controller.signal.aborted) return false;
      setStaleReview(false);
      setCards(dueCards);
      setIndex(0);
      setRevealed(false);
      setRating(null);
      setCompleted(dueCards.length === 0);
      focusNextCardRef.current = dueCards.length > 0;
      focusCompletedHeadingRef.current = dueCards.length === 0;
      return true;
    } catch (reason) {
      if (mountedRef.current && !controller.signal.aborted) setError(errorMessage(reason));
      return false;
    } finally {
      if (mountedRef.current && !controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadDueCards();
    return () => {
      mountedRef.current = false;
      requestRef.current?.abort();
    };
  }, [loadDueCards]);

  useEffect(() => {
    if (focusNextCardRef.current && !loading && currentCard) {
      cardHeadingRef.current?.focus();
      focusNextCardRef.current = false;
    }
  }, [cards, currentCard, loading]);

  useEffect(() => {
    if (revealed && focusBackAfterRevealRef.current) {
      backHeadingRef.current?.focus();
      focusBackAfterRevealRef.current = false;
    }
  }, [revealed]);

  useEffect(() => {
    if (staleReview && !loading) staleRefreshRef.current?.focus();
  }, [loading, staleReview]);

  useEffect(() => {
    if (completed && !loading && focusCompletedHeadingRef.current) {
      completedHeadingRef.current?.focus();
      focusCompletedHeadingRef.current = false;
    }
  }, [completed, loading]);

  const refreshReviewQueue = useCallback(async () => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    try {
      await loadDueCards();
    } finally {
      refreshInFlightRef.current = false;
    }
  }, [loadDueCards]);

  async function submitRating(selectedRating: FlashcardRating) {
    const card = currentCard;
    if (!card || !revealed || ratingInFlightRef.current) return;

    ratingInFlightRef.current = true;
    setRating(selectedRating);
    setError('');
    try {
      await submitFlashcardReview(card.id, selectedRating, card.version);
      if (!mountedRef.current) return;
      setRevealed(false);
      setRating(null);

      if (index + 1 < cards.length) {
        focusNextCardRef.current = true;
        setIndex(index + 1);
      } else if (cards.length === MAX_DUE_FLASHCARD_LIMIT) {
        focusCompletedHeadingRef.current = true;
        const refreshed = await loadDueCards();
        if (!refreshed && mountedRef.current) setCompleted(true);
      } else {
        focusCompletedHeadingRef.current = true;
        setCompleted(true);
      }
    } catch (reason) {
      if (mountedRef.current) {
        setError(reviewErrorMessage(reason));
        setStaleReview(reason instanceof ApiError && (reason.status === 404 || reason.status === 409));
      }
      setRating(null);
    } finally {
      ratingInFlightRef.current = false;
    }
  }

  const progressText = completed
    ? 'Review complete. No more cards are due.'
    : currentCard
      ? `Card ${index + 1} of ${cards.length}${revealed ? '. Answer revealed.' : '.'}`
      : '';

  return (
    <div className="min-h-dvh bg-background px-4 pb-12 sm:px-6">
      <header className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 py-5">
        <Link to="/chats" className="rounded-full px-3 py-2 text-sm font-medium text-accent hover:bg-hover">
          Back to chats
        </Link>
        <nav aria-label="Flashcard navigation" className="flex items-center gap-1">
          <Link to="/flashcards" className="rounded-full px-3 py-2 text-sm text-muted hover:bg-hover hover:text-text">
            Flashcards
          </Link>
          <Link to="/review" aria-current="page" className="rounded-full bg-accent-soft px-3 py-2 text-sm font-medium text-accent">
            Review
          </Link>
        </nav>
        <ThemeToggle />
      </header>

      <main className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="font-display text-3xl leading-tight sm:text-4xl">Daily review</h1>
          <p role="status" aria-live="polite" className="mt-2 text-sm text-muted">{progressText}</p>
        </div>

        {error && <p role="alert" className="rounded-card bg-surface p-4 text-sm text-danger">{error}</p>}
        {loading ? (
          <p role="status" className="text-sm text-muted">Loading due flashcards…</p>
        ) : currentCard && !completed ? (
          <article className="rounded-panel bg-surface p-6 sm:p-9">
            <h2 ref={cardHeadingRef} tabIndex={-1} className="sr-only">
              Flashcard {index + 1}
            </h2>
            <section aria-labelledby="review-front-heading" className="min-h-36">
              <h3 id="review-front-heading" className="text-xs font-semibold uppercase tracking-wide text-muted">Front</h3>
              <p className="mt-3 whitespace-pre-wrap break-words text-lg leading-8">{currentCard.front}</p>
            </section>
            {revealed ? (
              <section aria-labelledby="review-back-heading" className="mt-7 border-t border-border pt-6">
                <h3
                  ref={backHeadingRef}
                  id="review-back-heading"
                  tabIndex={-1}
                  className="text-xs font-semibold uppercase tracking-wide text-muted"
                >
                  Back
                </h3>
                <p className="mt-3 whitespace-pre-wrap break-words text-lg leading-8">{currentCard.back}</p>
              </section>
            ) : (
              <button
                type="button"
                disabled={staleReview}
                onClick={() => {
                  focusBackAfterRevealRef.current = true;
                  setRevealed(true);
                }}
                className="mt-7 rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-accent-text hover:bg-accent-hover"
              >
                Reveal answer
              </button>
            )}

            {revealed && (
              <div role="group" aria-label="Rate this flashcard" className="mt-7 flex flex-wrap gap-2 border-t border-border pt-5">
                {RATINGS.map(({ value, label }) => (
                  <button
                    key={value}
                    type="button"
                    disabled={rating !== null || staleReview}
                    onClick={() => void submitRating(value)}
                    className="min-w-20 flex-1 rounded-full bg-field px-4 py-3 text-sm font-medium transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-wait disabled:opacity-60"
                  >
                    {rating === value ? 'Saving…' : label}
                  </button>
                ))}
              </div>
            )}
            {staleReview && (
              <button
                ref={staleRefreshRef}
                type="button"
                onClick={() => void refreshReviewQueue()}
                className="mt-4 rounded-full bg-field px-4 py-2 text-sm font-medium hover:bg-hover"
              >
                Refresh review queue
              </button>
            )}
          </article>
        ) : completed ? (
          <section className="rounded-panel bg-surface p-7 text-center">
            <h2 ref={completedHeadingRef} tabIndex={-1} className="font-display text-2xl">You’re all caught up</h2>
            <p className="mt-2 text-sm text-muted">
              {error
                ? 'Your review was saved, but remaining due cards could not be loaded. Check again to continue.'
                : 'There are no more flashcards due for review right now.'}
            </p>
            <button
              type="button"
              onClick={() => void loadDueCards()}
              className="mt-5 rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-accent-text hover:bg-accent-hover"
            >
              Check again
            </button>
          </section>
        ) : (
          <button
            type="button"
            onClick={() => void loadDueCards()}
            className="rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-accent-text hover:bg-accent-hover"
          >
            Retry loading due cards
          </button>
        )}
      </main>
    </div>
  );
}
