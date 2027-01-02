import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { FlashcardEditorDialog } from './FlashcardEditorDialog.tsx';
import type { FlashcardDraft } from '../api/flashcards.ts';
import { ApiError } from '../api/client.ts';

const startingCard = { front: 'What is SM-2?', back: 'A spaced repetition algorithm.' };

function renderEditor(
  onSave = vi.fn().mockResolvedValue(undefined),
  onCancel = vi.fn(),
  initialCards: FlashcardDraft[] = [startingCard],
) {
  return {
    onSave,
    onCancel,
    ...render(
      <>
        <button type="button">Open editor</button>
        <FlashcardEditorDialog
          title="Edit flashcards"
          initialCards={initialCards}
          onSave={onSave}
          onCancel={onCancel}
        />
      </>,
    ),
  };
}

function ClosingHarness({ onSave, onCancel }: {
  onSave: (cards: FlashcardDraft[]) => Promise<void>;
  onCancel: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Open editor</button>
      {open && (
        <FlashcardEditorDialog
          title="Edit flashcards"
          initialCards={[startingCard]}
          onSave={onSave}
          onCancel={() => {
            onCancel();
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

describe('FlashcardEditorDialog', () => {
  it('edits both sides and saves only after explicit confirmation', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderEditor(onSave);

    const front = screen.getByLabelText('Front');
    const back = screen.getByLabelText('Back');
    expect(front).toHaveFocus();
    expect(onSave).not.toHaveBeenCalled();

    await user.clear(front);
    await user.type(front, 'Define spaced repetition');
    await user.clear(back);
    await user.type(back, 'Reviewing information at increasing intervals.');
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText('24 / 300 characters')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save flashcards' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith([
      { front: 'Define spaced repetition', back: 'Reviewing information at increasing intervals.' },
    ]));
  });

  it('adds and removes cards while keeping the save batch within ten cards', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderEditor(onSave);

    for (let index = 0; index < 9; index += 1) {
      await user.click(screen.getByRole('button', { name: 'Add card' }));
    }
    expect(screen.getAllByText(/^Card \d+$/)).toHaveLength(10);
    expect(screen.getByRole('button', { name: 'Add card' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Remove card 1' }));
    const fronts = screen.getAllByLabelText('Front');
    const backs = screen.getAllByLabelText('Back');
    await user.type(fronts[0]!, 'First remaining card');
    await user.type(backs[0]!, 'First remaining answer');
    expect(screen.getAllByText(/^Card \d+$/)).toHaveLength(9);
    expect(screen.getByRole('button', { name: 'Add card' })).toBeEnabled();
  });

  it('blocks content beyond the server character limits', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    renderEditor(onSave);
    const front = screen.getByLabelText('Front');
    const back = screen.getByLabelText('Back');

    fireEvent.change(front, { target: { value: 'x'.repeat(301) } });
    fireEvent.change(back, { target: { value: 'y'.repeat(1_001) } });
    fireEvent.click(screen.getByRole('button', { name: 'Save flashcards' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Card 1 front must be 1–300 characters.');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('preserves edits and explains the card limit after a rejected save', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn()
      .mockRejectedValueOnce(new ApiError('A user may save at most 1,000 flashcards', 409))
      .mockResolvedValueOnce(undefined);
    renderEditor(onSave);
    const front = screen.getByLabelText('Front');

    await user.clear(front);
    await user.type(front, 'Keep this unsaved edit');
    await user.click(screen.getByRole('button', { name: 'Save flashcards' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('1,000-flashcard limit');
    expect(front).toHaveValue('Keep this unsaved edit');
    await user.click(screen.getByRole('button', { name: 'Save flashcards' }));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
  });

  it('discards edits on cancel and restores focus to the invoking control', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onCancel = vi.fn();
    render(
      <ClosingHarness
        onSave={onSave}
        onCancel={onCancel}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'Open editor' });
    await user.click(trigger);

    await user.clear(screen.getByLabelText('Front'));
    await user.type(screen.getByLabelText('Front'), 'Unsaved change');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onCancel).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it('prevents duplicate submissions while saving', async () => {
    const user = userEvent.setup();
    let resolveSave!: () => void;
    const onSave = vi.fn(() => new Promise<void>((resolve) => { resolveSave = resolve; }));
    renderEditor(onSave);
    const save = screen.getByRole('button', { name: 'Save flashcards' });

    await user.click(save);
    fireEvent.click(save);
    expect(onSave).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();

    resolveSave();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save flashcards' })).toBeEnabled());
  });

  it('keeps keyboard focus inside the dialog while saving controls are disabled', async () => {
    const user = userEvent.setup();
    let resolveSave!: () => void;
    const onSave = vi.fn(() => new Promise<void>((resolve) => { resolveSave = resolve; }));
    renderEditor(onSave);

    const save = screen.getByRole('button', { name: 'Save flashcards' });
    await user.click(save);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveFocus();
    await user.tab();
    expect(dialog).toHaveFocus();

    resolveSave();
    await waitFor(() => expect(save).toHaveFocus());
  });
});
