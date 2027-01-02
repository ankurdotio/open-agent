import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import {
  deleteFlashcard,
  listFlashcards,
  updateFlashcard,
} from '../api/flashcards.ts';
import type { Flashcard, FlashcardDraft } from '../api/flashcards.ts';
import { FlashcardEditorDialog } from '../components/FlashcardEditorDialog.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';

function errorMessage(reason: unknown): string {
  if (reason instanceof ApiError) return reason.message;
  return reason instanceof Error ? reason.message : 'Unable to load flashcards. Please try again.';
}

export function FlashcardsPage() {
  const [cards, setCards] = useState<Flashcard[]>([]);
  const [editingCard, setEditingCard] = useState<Flashcard | null>(null);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [deletingCardId, setDeletingCardId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [status, setStatus] = useState('');
  const mountedRef = useRef(false);
  const listRequestRef = useRef<AbortController | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const deleteConfirmationRef = useRef<HTMLDivElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const deleteButtonRefs = useRef(new Map<string, HTMLButtonElement>());
  const restoreDeleteFocusRef = useRef<string | null>(null);
  const focusHeadingAfterDeleteRef = useRef(false);

  const loadCards = useCallback(async () => {
    listRequestRef.current?.abort();
    const controller = new AbortController();
    listRequestRef.current = controller;
    setLoading(true);
    setLoadError('');
    try {
      const savedCards = await listFlashcards(controller.signal);
      if (mountedRef.current && !controller.signal.aborted) setCards(savedCards);
    } catch (reason) {
      if (mountedRef.current && !controller.signal.aborted) setLoadError(errorMessage(reason));
    } finally {
      if (mountedRef.current && !controller.signal.aborted) setLoading(false);
      if (listRequestRef.current === controller) listRequestRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadCards();
    return () => {
      mountedRef.current = false;
      listRequestRef.current?.abort();
      listRequestRef.current = null;
    };
  }, [loadCards]);

  useEffect(() => {
    if (deletingCardId) {
      deleteConfirmationRef.current?.focus();
    } else if (confirmingDeleteId) {
      cancelDeleteRef.current?.focus();
    } else if (restoreDeleteFocusRef.current) {
      deleteButtonRefs.current.get(restoreDeleteFocusRef.current)?.focus();
      restoreDeleteFocusRef.current = null;
    }
  }, [confirmingDeleteId, deletingCardId]);

  useEffect(() => {
    if (focusHeadingAfterDeleteRef.current) {
      headingRef.current?.focus();
      focusHeadingAfterDeleteRef.current = false;
    }
  }, [cards]);

  async function saveEdit(drafts: FlashcardDraft[]) {
    const cardToEdit = editingCard;
    if (!cardToEdit) return;
    const updated = await updateFlashcard(cardToEdit.id, drafts[0]);
    if (!mountedRef.current) return;
    setCards((current) => current.map((card) => (card.id === updated.id ? updated : card)));
    setEditingCard(null);
    setActionError('');
    setStatus('Flashcard updated.');
  }

  async function confirmDelete(cardId: string) {
    if (deletingCardId) return;
    setDeletingCardId(cardId);
    setActionError('');
    try {
      await deleteFlashcard(cardId);
      if (!mountedRef.current) return;
      focusHeadingAfterDeleteRef.current = true;
      setCards((current) => current.filter((card) => card.id !== cardId));
      setConfirmingDeleteId(null);
      setStatus('Flashcard deleted.');
    } catch (reason) {
      if (mountedRef.current) setActionError(errorMessage(reason));
    } finally {
      if (mountedRef.current) setDeletingCardId(null);
    }
  }

  return (
    <div className="min-h-dvh bg-background px-4 pb-12 sm:px-6">
      <header className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 py-5">
        <Link to="/chats" className="rounded-full px-3 py-2 text-sm font-medium text-accent hover:bg-hover">
          Back to chats
        </Link>
        <nav aria-label="Flashcard navigation" className="flex items-center gap-1">
          <Link to="/flashcards" aria-current="page" className="rounded-full bg-accent-soft px-3 py-2 text-sm font-medium text-accent">
            Flashcards
          </Link>
          <Link to="/review" className="rounded-full px-3 py-2 text-sm text-muted hover:bg-hover hover:text-text">
            Review
          </Link>
        </nav>
        <ThemeToggle />
      </header>

      <main className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 ref={headingRef} tabIndex={-1} className="font-display text-3xl leading-tight sm:text-4xl">Your flashcards</h1>
            {!loading && !loadError && (
              <p className="mt-2 text-sm text-muted">{cards.length} of 1,000 cards</p>
            )}
          </div>
          <Link to="/review" className="rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-accent-text hover:bg-accent-hover">
            Review due cards
          </Link>
        </div>

        {loadError && (
          <div role="alert" className="rounded-card bg-surface p-4 text-sm text-danger">
            <p>{loadError}</p>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadCards()}
              className="mt-3 rounded-full bg-field px-4 py-2 text-sm font-medium text-text hover:bg-hover disabled:opacity-60"
            >
              Retry loading flashcards
            </button>
          </div>
        )}
        {actionError && <p role="alert" className="rounded-card bg-surface p-4 text-sm text-danger">{actionError}</p>}
        {status && <p role="status" aria-live="polite" className="text-sm text-muted">{status}</p>}
        {loading ? (
          <p role="status" className="text-sm text-muted">Loading flashcards…</p>
        ) : loadError ? null : cards.length === 0 ? (
          <section className="rounded-panel bg-surface p-7 text-center">
            <h2 className="font-display text-2xl">No flashcards yet</h2>
            <p className="mt-2 text-sm text-muted">Generate cards from an assistant answer and save the drafts you want to keep.</p>
            <Link to="/chats" className="mt-5 inline-flex rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-accent-text hover:bg-accent-hover">
              Return to chat
            </Link>
          </section>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {cards.map((card, index) => (
              <li key={card.id}>
                <article className="h-full rounded-panel bg-surface p-5 sm:p-6">
                  <div className="space-y-4">
                    <section>
                      <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">Front</h2>
                      <p className="mt-1 whitespace-pre-wrap break-words">{card.front}</p>
                    </section>
                    <section>
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">Back</h3>
                      <p className="mt-1 whitespace-pre-wrap break-words">{card.back}</p>
                    </section>
                  </div>
                  <p className="mt-4 text-xs text-muted">
                    {card.reviewCount} {card.reviewCount === 1 ? 'review' : 'reviews'}
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-border pt-4">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCard(card);
                        setActionError('');
                      }}
                      className="rounded-full bg-field px-4 py-2 text-sm font-medium hover:bg-hover"
                    >
                      Edit card {index + 1}
                    </button>
                    {confirmingDeleteId === card.id ? (
                      <div
                        ref={deleteConfirmationRef}
                        role="group"
                        aria-label={`Confirm deleting card ${index + 1}`}
                        aria-busy={deletingCardId === card.id}
                        tabIndex={-1}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <span className="text-sm text-muted">Delete this card?</span>
                        <button
                          ref={cancelDeleteRef}
                          type="button"
                          disabled={deletingCardId === card.id}
                          onClick={() => {
                            restoreDeleteFocusRef.current = card.id;
                            setConfirmingDeleteId(null);
                          }}
                          className="rounded-full px-3 py-2 text-sm text-muted hover:bg-hover disabled:opacity-60"
                        >
                          Cancel delete
                        </button>
                        <button
                          type="button"
                          disabled={deletingCardId === card.id}
                          onClick={() => void confirmDelete(card.id)}
                          className="rounded-full bg-danger px-3 py-2 text-sm font-medium text-background disabled:opacity-60"
                        >
                          {deletingCardId === card.id ? 'Deleting…' : 'Confirm delete'}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        ref={(element) => {
                          if (element) deleteButtonRefs.current.set(card.id, element);
                          else deleteButtonRefs.current.delete(card.id);
                        }}
                        onClick={() => {
                          setConfirmingDeleteId(card.id);
                          setStatus('');
                        }}
                        className="rounded-full px-4 py-2 text-sm text-danger hover:bg-hover"
                      >
                        Delete card {index + 1}
                      </button>
                    )}
                  </div>
                </article>
              </li>
            ))}
          </ul>
        )}
      </main>

      {editingCard && (
        <FlashcardEditorDialog
          title="Edit flashcard"
          initialCards={[{ front: editingCard.front, back: editingCard.back }]}
          onSave={saveEdit}
          onCancel={() => setEditingCard(null)}
          saveLabel="Save changes"
          allowAdd={false}
          allowRemove={false}
        />
      )}
    </div>
  );
}
