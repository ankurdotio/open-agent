import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FlashcardsPage } from './FlashcardsPage.tsx';
import type { Flashcard } from '../api/flashcards.ts';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';

function card(id: string, overrides: Partial<Flashcard> = {}): Flashcard {
  return {
    id,
    front: 'What is SM-2?',
    back: 'A spaced repetition algorithm.',
    reviewCount: 2,
    repetitions: 2,
    intervalDays: 6,
    easeFactor: 2.5,
    dueAt: '2026-01-01T00:00:00.000Z',
    version: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function success(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, message: 'ok', data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderPage() {
  return render(
    <MemoryRouter>
      <ThemeProvider><FlashcardsPage /></ThemeProvider>
    </MemoryRouter>,
  );
}

describe('FlashcardsPage', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('lists saved cards, edits them and deletes only after confirmation', async () => {
    const user = userEvent.setup();
    const savedCard = card('card-1');
    const editedCard = card('card-1', { front: 'Define SM-2', version: 3 });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(success({ cards: [savedCard] }))
      .mockResolvedValueOnce(success({ card: editedCard }))
      .mockResolvedValueOnce(success({ card: editedCard }));
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    expect(await screen.findByText(savedCard.front)).toBeInTheDocument();
    expect(screen.getByText(savedCard.back)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit card 1' }));
    await user.clear(screen.getByLabelText('Front'));
    await user.type(screen.getByLabelText('Front'), 'Define SM-2');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Define SM-2')).toBeInTheDocument();
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/flashcards/card-1');
    expect((fetchMock.mock.calls[1]?.[1] as RequestInit).method).toBe('PATCH');
    expect(JSON.parse((fetchMock.mock.calls[1]?.[1] as RequestInit).body as string))
      .toEqual({ front: 'Define SM-2', back: savedCard.back });

    await user.click(screen.getByRole('button', { name: 'Delete card 1' }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Cancel delete' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Cancel delete' }));
    expect(screen.getByRole('button', { name: 'Delete card 1' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Delete card 1' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));
    expect(await screen.findByText('No flashcards yet')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Your flashcards' })).toHaveFocus();
    expect(fetchMock.mock.calls[2]?.[0]).toBe('/api/flashcards/card-1');
    expect((fetchMock.mock.calls[2]?.[1] as RequestInit).method).toBe('DELETE');
  });

  it('shows API failures without removing the saved cards', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(success({ cards: [card('card-1')] }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        success: false,
        message: 'Unable to delete card',
        error: { code: 'DELETE_FAILED', details: [] },
      }), { status: 500, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    expect(await screen.findByText('What is SM-2?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete card 1' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to delete card');
    expect(screen.getByText('What is SM-2?')).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it('shows a recoverable load error instead of a false empty state', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        success: false,
        message: 'Unable to load flashcards',
        error: { code: 'LOAD_FAILED', details: [] },
      }), { status: 500, headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(success({ cards: [card('card-1')] }));
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load flashcards');
    expect(screen.queryByText('No flashcards yet')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry loading flashcards' }));
    expect(await screen.findByText('What is SM-2?')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
