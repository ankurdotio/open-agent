import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';
import { ChatPage } from './ChatPage.tsx';

// Fake logged-in user
vi.mock('../auth/AuthContext.tsx', () => ({
  useAuth: () => ({ user: { name: 'Student' }, logout: vi.fn() }),
}));

// Shows the current URL so tests can read it
function Path() {
  return <output data-testid="path">{useLocation().pathname}</output>;
}

function renderChat() {
  render(
    <MemoryRouter initialEntries={['/chats/chat-1']}>
      <ThemeProvider>
        <Routes>
          <Route path="/chats" element={<ChatPage />} />
          <Route path="/chats/:chatId" element={<ChatPage />} />
        </Routes>
        <Path />
      </ThemeProvider>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

const messageBox = () => screen.getByRole('textbox', { name: 'Message' });
const path = () => screen.getByTestId('path').textContent;

describe('keyboard shortcuts', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    // Fake server: no real network calls
    vi.stubGlobal('fetch', vi.fn(async (url: string) => Response.json({
      success: true,
      data: url.endsWith('/messages') ? { messages: [] } : { conversations: [] },
    })));
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(['{Control>}{Shift>}O{/Shift}{/Control}', '{Meta>}{Shift>}O{/Shift}{/Meta}'])(
    'starts a new chat with %s', async (keys) => {
      const user = renderChat();
      await user.keyboard(keys);
      expect(path()).toBe('/chats');
      expect(messageBox()).toHaveFocus();
    });

  it('focuses the message box with Shift+Esc, even from another input', async () => {
    const user = renderChat();
    await user.click(screen.getByRole('searchbox'));
    await user.keyboard('{Shift>}{Escape}{/Shift}');
    expect(messageBox()).toHaveFocus();
  });

  it('opens with Ctrl+/, traps focus, closes on Esc and restores focus', async () => {
    const user = renderChat();
    await user.click(messageBox());
    await user.keyboard('{Control>}/{/Control}');
    const close = screen.getByRole('button', { name: 'Close' });
    expect(close).toHaveFocus();
    await user.tab();
    expect(close).toHaveFocus();
    await user.tab({ shift: true });
    expect(close).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(messageBox()).toHaveFocus();
  });

  it('opens from the header button and returns focus to it', async () => {
    const user = renderChat();
    const opener = screen.getByRole('button', { name: 'Keyboard shortcuts' });
    await user.click(opener);
    await user.keyboard('{Escape}');
    expect(opener).toHaveFocus();
  });

  it('ignores shortcuts while typing in another input', async () => {
    const user = renderChat();
    await user.click(screen.getByRole('searchbox'));
    await user.keyboard('{Control>}/{Shift>}O{/Shift}{/Control}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(path()).toBe('/chats/chat-1');
  });

  it.each([['MacIntel', 'Cmd'], ['Win32', 'Ctrl']])('shows the right key on %s', async (platform, key) => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
    const user = renderChat();
    await user.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }));
    expect(screen.getAllByText(key)).toHaveLength(2);
    vi.restoreAllMocks();
  });
});