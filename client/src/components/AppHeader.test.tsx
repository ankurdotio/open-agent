
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../api/chats.ts';
import { createSharedChat } from '../api/sharedChat.ts';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';
import { AppHeader } from './AppHeader.tsx';

vi.mock('../api/sharedChat.ts', () => ({
  createSharedChat: vi.fn(),
}));

describe('AppHeader', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
    vi.mocked(createSharedChat).mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const messages: Message[] = [
    { id: '1', role: 'user', content: 'Hello' },
    { id: '2', role: 'assistant', content: 'Hi there!' },
  ];

  function renderHeader() {
    return render(
      <ThemeProvider>
        <AppHeader
          title="Test conversation"
          sidebarCollapsed={false}
          onMenuClick={vi.fn()}
          messages={messages}
          chatId="chat-123"
        />
      </ThemeProvider>,
    );
  }

  it('disables export when there are no messages or a reply is streaming', () => {
    const { rerender } = render(
      <ThemeProvider>
        <AppHeader title="New chat" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={[]} busy={false} />
      </ThemeProvider>,
    );

    expect(screen.getByRole('button', { name: 'Export chat as Markdown' })).toBeDisabled();

    rerender(
      <ThemeProvider>
        <AppHeader title="New chat" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={messages} busy />
      </ThemeProvider>,
    );

    expect(screen.getByRole('button', { name: 'Export chat as Markdown' })).toBeDisabled();
  });

  it('downloads the current chat as Markdown and revokes the object URL', async () => {
    let exportedBlob: Blob | undefined;

    const createObjectURL = vi.fn((blob: Blob) => {
      exportedBlob = blob;
      return 'blob:chat-export';
    });

    const revokeObjectURL = vi.fn();

    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL,
      revokeObjectURL,
    });

    let downloadedName = '';

    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloadedName = this.download;
    });

    render(
      <ThemeProvider>
        <AppHeader
          title="Trip to Kyoto"
          sidebarCollapsed={false}
          onMenuClick={vi.fn()}
          messages={messages}
        />
      </ThemeProvider>,
    );

    await userEvent.click(screen.getByRole('button', { name: 'Export chat as Markdown' }));

    expect(createObjectURL).toHaveBeenCalledOnce();

    const blob = exportedBlob;
    expect(blob).toBeInstanceOf(Blob);

    if (!blob) throw new Error('Export did not create a Blob');

    expect(blob.type).toBe('text/markdown');
    expect(downloadedName).toBe('trip-to-kyoto.md');
    expect(click).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:chat-export');
  });

  it('creates a share link and copies it to the clipboard', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(createSharedChat).mockResolvedValue({ shareId: 'a'.repeat(64) });

    renderHeader();

    await user.click(screen.getByRole('button', { name: 'Share conversation' }));

    const expectedUrl = `${window.location.origin}/share/${'a'.repeat(64)}`;

    expect(createSharedChat).toHaveBeenCalledWith('chat-123');
    expect(writeText).toHaveBeenCalledWith(expectedUrl);
    expect(await screen.findByRole('status')).toHaveTextContent('Share link copied to clipboard.');
  });

  it('keeps the share link visible when clipboard copying fails', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockRejectedValue(new Error('Clipboard unavailable'));

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(createSharedChat).mockResolvedValue({ shareId: 'b'.repeat(64) });

    renderHeader();

    await user.click(screen.getByRole('button', { name: 'Share conversation' }));

    const expectedUrl = `${window.location.origin}/share/${'b'.repeat(64)}`;

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Share created. Copy the link below manually.',
    );

    expect(screen.getByRole('textbox', { name: 'Share link' })).toHaveValue(expectedUrl);
    expect(createSharedChat).toHaveBeenCalledWith('chat-123');
  });

  it('does not create a share when the user cancels confirmation', async () => {
    const user = userEvent.setup();

    vi.spyOn(window, 'confirm').mockReturnValue(false);

    renderHeader();

    await user.click(screen.getByRole('button', { name: 'Share conversation' }));

    expect(createSharedChat).not.toHaveBeenCalled();
  });
});
