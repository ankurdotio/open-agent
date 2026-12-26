
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSharedChat } from '../api/sharedChat.ts';
import { SharedChatPage } from './SharedChatPage.tsx';

vi.mock('../api/sharedChat.ts', () => ({
  getSharedChat: vi.fn(),
}));

describe('shared conversation page', () => {
  beforeEach(() => {
    vi.mocked(getSharedChat).mockReset();
  });

  afterEach(() => {
    document.querySelector('meta[name="robots"]')?.remove();
  });

  function renderPage() {
    return render(
      <MemoryRouter initialEntries={['/share/test-share-id']}>
        <Routes>
          <Route path="/share/:shareId" element={<SharedChatPage />} />
        </Routes>
      </MemoryRouter>,
    );
  }

  it('loads and displays a shared conversation', async () => {
    vi.mocked(getSharedChat).mockResolvedValue({
      title: 'Learning JavaScript',
      messages: [
        {
          role: 'user',
          content: 'What is a closure?',
          createdAt: '2026-12-22T10:00:00.000Z',
        },
        {
          role: 'assistant',
          content: 'A closure is a function with access to its outer scope.',
          createdAt: '2026-12-22T10:00:01.000Z',
        },
      ],
    });

    renderPage();

    expect(await screen.findByRole('heading', {
      name: 'Learning JavaScript',
    })).toBeInTheDocument();

    expect(screen.getByText('What is a closure?')).toBeInTheDocument();
    expect(
      screen.getByText(/A closure is a function/),
    ).toBeInTheDocument();

    expect(getSharedChat).toHaveBeenCalledWith('test-share-id');
  });

  it('shows an error when the shared conversation cannot be loaded', async () => {
    vi.mocked(getSharedChat).mockRejectedValue(new Error('Request failed'));

    renderPage();

    expect(
      await screen.findByRole('heading', {
        name: 'Conversation unavailable',
      }),
    ).toBeInTheDocument();

    expect(
      screen.getByText(/Unable to load this shared conversation/),
    ).toBeInTheDocument();
  });

  it('adds a noindex robots meta tag', async () => {
    vi.mocked(getSharedChat).mockResolvedValue({
      title: 'Public snapshot',
      messages: [],
    });

    renderPage();

    await waitFor(() => {
      expect(
        document.querySelector('meta[name="robots"]'),
      ).toHaveAttribute('content', 'noindex, nofollow');
    });
  });
});
