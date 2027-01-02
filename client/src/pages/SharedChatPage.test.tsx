import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client.ts';
import { getSharedChat } from '../api/share.ts';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';
import { SharedChatPage } from './SharedChatPage.tsx';

vi.mock('../api/share.ts', () => ({
  getSharedChat: vi.fn(),
}));

function renderPage() {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={['/share/abc123']}>
        <Routes>
          <Route path="/share/:shareId" element={<SharedChatPage />} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>,
  );
}

describe('SharedChatPage', () => {
  beforeEach(() => {
    vi.mocked(getSharedChat).mockReset();
    document.head.querySelector('meta[name="robots"]')?.remove();
  });

  it('renders the snapshot read-only with noindex and a start link', async () => {
    vi.mocked(getSharedChat).mockResolvedValue({
      title: 'Trip plan',
      messages: [
        { role: 'user', content: 'Plan a trip', createdAt: '2027-01-02T10:00:00.000Z' },
        { role: 'assistant', content: 'Here is **the plan**.', createdAt: '2027-01-02T10:01:00.000Z' },
      ],
      createdAt: '2027-01-02T10:02:00.000Z',
      sharedAt: '2027-01-02T10:02:00.000Z',
    });
    renderPage();

    expect(await screen.findByRole('heading', { name: 'Trip plan' })).toBeInTheDocument();
    expect(screen.getByText('Plan a trip')).toBeInTheDocument();
    expect(screen.getByText('the plan')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Start your own chat' })[0]).toHaveAttribute('href', '/chats');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex');
    expect(getSharedChat).toHaveBeenCalledWith('abc123');
  });

  it('shows an unavailable message for a deleted link', async () => {
    vi.mocked(getSharedChat).mockRejectedValue(new ApiError('Share link not found', 404));
    renderPage();

    expect(
      await screen.findByRole('heading', { name: 'This shared chat is unavailable' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start your own chat' })).toBeInTheDocument();
  });
});
