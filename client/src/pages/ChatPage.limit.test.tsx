import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTodayUsage } from '../api/usage.ts';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';
import { ChatPage } from './ChatPage.tsx';

vi.mock('../api/usage.ts', () => ({ getTodayUsage: vi.fn() }));
vi.mock('../auth/AuthContext.tsx', () => ({
  useAuth: () => ({ user: { name: 'Student' }, logout: vi.fn() }),
}));

const resetAt = '2030-01-02T00:00:00.000Z';
const resetTime = new Date(resetAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const usage = (used: number) => ({ limit: 20, used, resetAt });

function renderChat(path = '/chats') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <ThemeProvider>
        <Routes>
          <Route path="/chats" element={<ChatPage onChatActivityChange={vi.fn()} />} />
          <Route path="/chats/:chatId" element={<ChatPage onChatActivityChange={vi.fn()} />} />
        </Routes>
      </ThemeProvider>
    </MemoryRouter>,
  );
}

const sendButton = () => screen.getByRole('button', { name: 'Send message' });

describe('daily message limit in the chat page', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2030-01-01T23:00:00.000Z') });
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/conversation') {
          const chat = { id: 'chat-1', title: 'Maths', updatedAt: '2030-01-01T22:00:00.000Z' };
          return Response.json({ success: true, data: { conversations: [chat] } });
        }
        if (url === '/api/conversation/chat-1/messages') {
          const messages = [
            { id: 'message-1', role: 'user', content: 'Question' },
            { id: 'message-2', role: 'assistant', content: 'Old answer' },
          ];
          return Response.json({ success: true, data: { messages } });
        }
        if (url === '/api/conversation/chat-1/regenerate') {
          const error = {
            code: 'DAILY_LIMIT_REACHED',
            details: [{ field: 'resetAt', message: resetAt }],
          };
          return Response.json(
            { success: false, message: 'Daily message limit reached', error },
            { status: 429 },
          );
        }
        throw new Error(`Unexpected request: ${url}`);
      }),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.mocked(getTodayUsage).mockReset();
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  it('shows how many messages are left when 10 or fewer remain', async () => {
    vi.mocked(getTodayUsage).mockResolvedValue(usage(10));
    renderChat();

    expect(await screen.findByText('10 messages left today.')).toBeInTheDocument();
  });

  it('keeps the typed text, disables Send and shows the reset time at zero', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    vi.mocked(getTodayUsage).mockResolvedValue(usage(20));
    renderChat();
    expect(await screen.findByText(new RegExp(resetTime))).toHaveTextContent('No messages left today.');

    const input = screen.getByRole('textbox', { name: 'Message' });
    await user.type(input, 'Keep me{Enter}');

    expect(input).toHaveValue('Keep me');
    expect(sendButton()).toBeDisabled();
  });

  it('unblocks Send at the reset time even when the refresh fails', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    vi.mocked(getTodayUsage).mockResolvedValueOnce(usage(20)).mockRejectedValue(new Error('offline'));
    renderChat();
    await screen.findByText(/No messages left today/);
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Hello');
    expect(sendButton()).toBeDisabled();

    await act(() => vi.advanceTimersByTimeAsync(60 * 60 * 1000));

    expect(sendButton()).toBeEnabled();
    expect(screen.queryByText(/No messages left today/)).not.toBeInTheDocument();
  });

  it('shows the reset time when regenerate is refused at the limit', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    vi.mocked(getTodayUsage).mockResolvedValueOnce(usage(0)).mockRejectedValue(new Error('offline'));
    renderChat('/chats/chat-1');

    await user.click(await screen.findByRole('button', { name: /regenerate/i }));

    expect(await screen.findByText(new RegExp(resetTime))).toBeInTheDocument();
    expect(screen.getByText('Old answer')).toBeInTheDocument();
  });
});
