import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';
import { SavedMessagesPage } from './SavedMessagesPage.tsx';

vi.mock('../auth/AuthContext.tsx', () => ({
  useAuth: () => ({ user: { name: 'Student' }, logout: vi.fn() }),
}));

describe('SavedMessagesPage', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  });

  it('renders the saved date and links to the exact saved message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/conversation') {
          return Response.json({
            success: true,
            data: { conversations: [{ id: 'chat-1', title: 'Trip to Kyoto' }] },
          });
        }
        if (url === '/api/saved-messages') {
          return Response.json({
            success: true,
            data: {
              messages: [
                {
                  id: '507f1f77bcf86cd799439011',
                  role: 'assistant',
                  content: 'Remember the train pass',
                  savedAt: '2026-12-31T12:00:00.000Z',
                  chatId: { _id: 'chat-1', title: 'Trip to Kyoto' },
                },
              ],
              nextPage: null,
            },
          });
        }
        throw new Error(`Unexpected request: ${url}`);
      }),
    );

    render(
      <MemoryRouter>
        <ThemeProvider>
          <SavedMessagesPage />
        </ThemeProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Remember the train pass')).toBeInTheDocument();
    const expectedDate = new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date('2026-12-31T12:00:00.000Z'));
    expect(screen.getByText(`Saved ${expectedDate}`)).toBeInTheDocument();
    const content = screen.getByText('Remember the train pass');
    expect(content.closest('a')).toHaveAttribute('href', '/chats/chat-1?message=507f1f77bcf86cd799439011');
  });

  it('removes a saved message after the unsave API succeeds', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === '/api/conversation') {
          return Response.json({ success: true, data: { conversations: [] } });
        }
        if (url === '/api/saved-messages') {
          return Response.json({
            success: true,
            data: {
              messages: [
                {
                  id: '507f1f77bcf86cd799439011',
                  role: 'user',
                  content: 'Temporary content',
                  savedAt: '2026-12-31T12:00:00.000Z',
                  chatId: 'chat-1',
                },
              ],
              nextPage: null,
            },
          });
        }
        if (url === '/api/conversation/chat-1/messages/507f1f77bcf86cd799439011/saved') {
          expect(init?.method).toBe('PATCH');
          return Response.json({
            success: true,
            message: 'Unsaved',
            data: { id: '507f1f77bcf86cd799439011' },
          });
        }
        throw new Error(`Unexpected request: ${url}`);
      }),
    );

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ThemeProvider>
          <SavedMessagesPage />
        </ThemeProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Temporary content')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Remove saved message' }));

    expect(await screen.findByText('No saved messages yet')).toBeInTheDocument();
  });
});
