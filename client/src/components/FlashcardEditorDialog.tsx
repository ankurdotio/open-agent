import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, MouseEvent } from 'react';
import {
  MAX_FLASHCARD_BACK_LENGTH,
  MAX_FLASHCARD_BATCH_SIZE,
  MAX_FLASHCARD_FRONT_LENGTH,
  validateFlashcardDrafts,
} from '../api/flashcards.ts';
import type { FlashcardDraft } from '../api/flashcards.ts';
import { ApiError } from '../api/client.ts';

type EditorCard = FlashcardDraft & { key: number };

type Props = {
  title: string;
  initialCards: readonly FlashcardDraft[];
  onSave: (cards: FlashcardDraft[]) => Promise<void>;
  onCancel: () => void;
  saveLabel?: string;
  allowAdd?: boolean;
  allowRemove?: boolean;
};

function saveErrorMessage(reason: unknown): string {
  if (reason instanceof ApiError && reason.status === 409) {
    return 'You have reached the 1,000-flashcard limit. Delete a card before saving more.';
  }
  return reason instanceof Error ? reason.message : 'Unable to save flashcards. Please try again.';
}

export function FlashcardEditorDialog({
  title,
  initialCards,
  onSave,
  onCancel,
  saveLabel = 'Save flashcards',
  allowAdd = true,
  allowRemove = true,
}: Props) {
  const titleId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const firstFrontRef = useRef<HTMLTextAreaElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const nextKeyRef = useRef(initialCards.length);
  const [cards, setCards] = useState<EditorCard[]>(() =>
    initialCards.map((card, key) => ({ ...card, key })),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saveAttempted, setSaveAttempted] = useState(false);
  const drafts = cards.map(({ front, back }) => ({ front, back }));
  const validationError = saveAttempted ? validateFlashcardDrafts(drafts) : null;

  useEffect(() => {
    mountedRef.current = true;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    firstFrontRef.current?.focus();
    return () => {
      mountedRef.current = false;
      if (previousFocusRef.current?.isConnected) previousFocusRef.current.focus();
      previousFocusRef.current = null;
    };
  }, []);

  useEffect(() => {
    const activeElement = document.activeElement;
    const activeControlDisabled =
      (activeElement instanceof HTMLButtonElement || activeElement instanceof HTMLTextAreaElement) &&
      activeElement.disabled;
    if (saving && (!formRef.current?.contains(activeElement) || activeControlDisabled)) {
      formRef.current?.focus();
    } else if (!saving && document.activeElement === formRef.current) {
      saveButtonRef.current?.focus();
    }
  }, [saving]);

  function updateCard(key: number, field: keyof FlashcardDraft, value: string) {
    setCards((current) =>
      current.map((card) => (card.key === key ? { ...card, [field]: value } : card)),
    );
    setError('');
    setSaveAttempted(false);
  }

  function addCard() {
    if (cards.length >= MAX_FLASHCARD_BATCH_SIZE) return;
    setCards((current) => [
      ...current,
      { key: nextKeyRef.current++, front: '', back: '' },
    ]);
    setError('');
    setSaveAttempted(false);
  }

  function removeCard(key: number) {
    setCards((current) => current.filter((card) => card.key !== key));
    setError('');
    setSaveAttempted(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current) return;

    setSaveAttempted(true);
    const invalid = validateFlashcardDrafts(drafts);
    if (invalid) return;

    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      await onSave(drafts);
    } catch (reason) {
      if (mountedRef.current) setError(saveErrorMessage(reason));
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!saving) onCancel();
      return;
    }
    if (event.key !== 'Tab') return;

    const focusable = event.currentTarget.querySelectorAll<HTMLElement>(
      'button:not([disabled]), textarea:not([disabled])',
    );
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) {
      event.preventDefault();
      return;
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function handleBackdropMouseDown(event: MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget && !saving) onCancel();
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-overlay p-4"
      onMouseDown={handleBackdropMouseDown}
    >
      <form
        ref={formRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={saving}
        tabIndex={-1}
        onSubmit={submit}
        onKeyDown={handleKeyDown}
        className="my-auto max-h-[calc(100dvh-2rem)] w-full max-w-2xl overflow-y-auto rounded-panel bg-surface p-5 shadow-xl sm:p-7"
      >
        <h2 id={titleId} className="mb-5 font-display text-2xl tracking-tight">{title}</h2>

        <div className="space-y-5">
          {cards.map((card, index) => {
            const frontId = `${titleId}-front-${card.key}`;
            const backId = `${titleId}-back-${card.key}`;
            const frontCountId = `${frontId}-count`;
            const backCountId = `${backId}-count`;
            return (
              <fieldset key={card.key} className="space-y-3 rounded-card border border-border p-4">
                <legend className="px-1 text-sm font-medium">Card {index + 1}</legend>
                <div>
                  <label htmlFor={frontId} className="mb-1.5 block text-sm font-medium">Front</label>
                  <textarea
                    id={frontId}
                    ref={index === 0 ? firstFrontRef : undefined}
                    rows={2}
                    maxLength={MAX_FLASHCARD_FRONT_LENGTH}
                    value={card.front}
                    disabled={saving}
                    aria-describedby={frontCountId}
                    aria-invalid={validationError?.startsWith(`Card ${index + 1} front`) || undefined}
                    onChange={(event) => updateCard(card.key, 'front', event.target.value)}
                    className="w-full resize-y rounded-card bg-field px-3 py-2 text-sm disabled:opacity-60"
                  />
                  <p id={frontCountId} className="mt-1 text-right text-xs text-muted">
                    {card.front.length} / {MAX_FLASHCARD_FRONT_LENGTH} characters
                  </p>
                </div>
                <div>
                  <label htmlFor={backId} className="mb-1.5 block text-sm font-medium">Back</label>
                  <textarea
                    id={backId}
                    rows={3}
                    maxLength={MAX_FLASHCARD_BACK_LENGTH}
                    value={card.back}
                    disabled={saving}
                    aria-describedby={backCountId}
                    aria-invalid={validationError?.startsWith(`Card ${index + 1} back`) || undefined}
                    onChange={(event) => updateCard(card.key, 'back', event.target.value)}
                    className="w-full resize-y rounded-card bg-field px-3 py-2 text-sm disabled:opacity-60"
                  />
                  <p id={backCountId} className="mt-1 text-right text-xs text-muted">
                    {card.back.length} / {MAX_FLASHCARD_BACK_LENGTH} characters
                  </p>
                </div>
                {allowRemove && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => removeCard(card.key)}
                    className="rounded-full px-3 py-1.5 text-sm text-danger hover:bg-hover disabled:opacity-60"
                  >
                    Remove card {index + 1}
                  </button>
                )}
              </fieldset>
            );
          })}
        </div>

        {allowAdd && (
          <button
            type="button"
            disabled={saving || cards.length >= MAX_FLASHCARD_BATCH_SIZE}
            onClick={addCard}
            className="mt-4 rounded-full bg-field px-4 py-2 text-sm font-medium hover:bg-hover disabled:opacity-60"
          >
            Add card
          </button>
        )}
        {(validationError || error) && (
          <p role="alert" className="mt-4 text-sm text-danger">{validationError || error}</p>
        )}

        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onCancel}
            className="rounded-full px-4 py-2 text-sm text-muted hover:bg-hover disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            ref={saveButtonRef}
            type="submit"
            disabled={saving || Boolean(validationError)}
            className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-text hover:bg-accent-hover disabled:opacity-60"
          >
            {saving ? 'Saving…' : saveLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
