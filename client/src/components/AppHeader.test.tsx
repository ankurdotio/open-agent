import { createRef } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getAccessToken, request } from '../api/client.ts';
import { readDeletionRetry } from '../auth/deletionRetry.ts';
import type { Message } from '../api/chats.ts';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';
import { AppHeader } from './AppHeader.tsx';

vi.mock('../api/client.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client.ts')>();
  return {
    ...actual,
    getAccessToken: vi.fn(),
    request: vi.fn(),
    setAccessToken: vi.fn(),
  };
});

const mockUser = vi.hoisted(() => ({
  id: 'user-id',
  name: 'Student',
  email: 'student@example.com',
  hasPassword: false as boolean,
}));

vi.mock('../auth/AuthContext.tsx', () => ({
  useAuth: () => ({ user: mockUser }),
}));

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.mocked(request).mockReset();
    vi.mocked(getAccessToken).mockReset();
    sessionStorage.clear();
    mockUser.hasPassword = false;
  });
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AppHeader export', () => {
  it('disables export when there are no messages or a reply is streaming', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );

    const { rerender } = render(
      <ThemeProvider>
        <AppHeader menuButtonRef={createRef<HTMLButtonElement>()} onSearchClick={vi.fn()}
          title="New chat"
          sidebarCollapsed={false}
          onMenuClick={vi.fn()}
          messages={[]}
        busy={false}
textSize="default"
onTextSizeChange={vi.fn()}
/>
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByRole('button', { name: 'Export chat as Markdown' })).toBeDisabled();

    const messages: Message[] = [{ id: '1', role: 'user', content: 'Hello' }];

    rerender(
      <ThemeProvider>
        <AppHeader menuButtonRef={createRef<HTMLButtonElement>()} onSearchClick={vi.fn()}
          title="New chat"
          sidebarCollapsed={false}
          onMenuClick={vi.fn()}
          messages={messages}
          busy
          textSize="default"
          onTextSizeChange={vi.fn()}
        />
      </ThemeProvider>,
    );

    expect(screen.getByRole('button', { name: 'Export chat as Markdown' })).toBeDisabled();
  });

  it('downloads the current chat as Markdown and revokes the object URL', async () => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false })),
  );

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

    const messages: Message[] = [
      { id: '1', role: 'user', content: 'What should I pack?' },
      { id: '2', role: 'assistant', content: 'Pack a light jacket.', toolsUsed: ['weather'] },
    ];

    render(
      <ThemeProvider>
        <AppHeader menuButtonRef={createRef<HTMLButtonElement>()} onSearchClick={vi.fn()}
          title="Trip to Kyoto"
          sidebarCollapsed={false}
          onMenuClick={vi.fn()}
          messages={messages}
          textSize="default"
          onTextSizeChange={vi.fn()}
        />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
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

  it('opens the custom instructions dialog from the header', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      success: true,
      message: 'Loaded',
      data: { instructions: { about: '', style: '' } },
    })));

    render(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="New chat" sidebarCollapsed={false} onMenuClick={vi.fn()} />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );
    await userEvent.click(screen.getByRole('button', { name: 'Custom instructions' }));

    expect(await screen.findByRole('dialog', { name: 'Custom instructions' })).toBeInTheDocument();
  });

  it('requires confirmation and explains reauthentication before deleting the account', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );
    mockUser.hasPassword = true;
    const user = userEvent.setup();
    vi.mocked(request).mockRejectedValueOnce(new Error('Please verify your identity again'));
    render(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()}
          title="New chat"
          sidebarCollapsed={false}
          onMenuClick={vi.fn()}
          onSearchClick={vi.fn()}
        />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    await user.click(screen.getByRole('button', { name: 'Account' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Danger zone');
    await user.click(screen.getByRole('button', { name: 'Delete account' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('This action cannot be undone.');
    expect(screen.getByText('student@example.com')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Reauthenticate with Google' })).toHaveAttribute(
      'href',
      '/api/auth/google/reauth',
    );
    await user.type(screen.getByLabelText('Current password'), 'valid-pass-123');
    await user.click(screen.getByRole('button', { name: 'Delete account permanently' }));

    await waitFor(() =>
      expect(request).toHaveBeenCalledWith('/auth/me', {
        method: 'DELETE',
        body: JSON.stringify({ password: 'valid-pass-123' }),
      }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Please verify your identity again');
  });

  it('disables account deletion until a password is entered', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );
    mockUser.hasPassword = true;

    const user = userEvent.setup();

    render(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()}
          title="New chat"
          sidebarCollapsed={false}
          onMenuClick={vi.fn()}
          onSearchClick={vi.fn()}
        />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    await user.click(screen.getByRole('button', { name: 'Account' }));
    await user.click(screen.getByRole('button', { name: 'Delete account' }));

    const deleteButton = screen.getByRole('button', { name: 'Delete account permanently' });

    expect(deleteButton).toBeDisabled();

    await user.type(screen.getByLabelText('Current password'), 'valid-pass-123');

    expect(deleteButton).toBeEnabled();
  });

  it('starts Google reauthentication through the bearer-authenticated JSON flow', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );
    mockUser.hasPassword = false;
    vi.mocked(request).mockResolvedValueOnce({
      authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=test',
    });
    const user = userEvent.setup();

    render(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()}
          title="New chat"
          sidebarCollapsed={false}
          onMenuClick={vi.fn()}
          onSearchClick={vi.fn()}
        />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    await user.click(screen.getByRole('button', { name: 'Account' }));
    await user.click(screen.getByRole('button', { name: 'Delete account' }));
    await user.click(screen.getByRole('link', { name: 'Reauthenticate with Google' }));

    expect(request).toHaveBeenCalledWith('/auth/google/reauth', {
      headers: { Accept: 'application/json' },
    });
  });

  it('stores a deletion retry after cleanup failure for page-refresh recovery', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );
    mockUser.hasPassword = true;
    vi.mocked(getAccessToken).mockReturnValue('expired');
    vi.mocked(request).mockRejectedValueOnce(new ApiError('Cleanup failed', 500));
    const user = userEvent.setup();

    render(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()}
          title="New chat"
          sidebarCollapsed={false}
          onMenuClick={vi.fn()}
          onSearchClick={vi.fn()}
        />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    await user.click(screen.getByRole('button', { name: 'Account' }));
    await user.click(screen.getByRole('button', { name: 'Delete account' }));
    await user.type(screen.getByLabelText('Current password'), 'valid-pass-123');
    await user.click(screen.getByRole('button', { name: 'Delete account permanently' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Cleanup failed');
    expect(readDeletionRetry()).toEqual({
      accessToken: 'expired',
      user: {
        id: 'user-id',
        name: 'Student',
        email: 'student@example.com',
        hasPassword: true,
      },
    });
  });
});

describe('AppHeader account data export', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('activates Large text size when clicked', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );

    const onTextSizeChange = vi.fn();

    const { rerender } = render(
      <ThemeProvider>
        <AppHeader onSearchClick={vi.fn()}
          title="New chat"
          sidebarCollapsed={false}
          onMenuClick={vi.fn()}
          messages={[]}
          busy={false}
          textSize="default"
          onTextSizeChange={onTextSizeChange}
        />
      </ThemeProvider>, { wrapper: MemoryRouter },
    );

    const largeButton = screen.getByRole('button', { name: 'large text size' });

    await userEvent.click(largeButton);

    expect(onTextSizeChange).toHaveBeenCalledWith('large');

    rerender(
      <ThemeProvider>
        <AppHeader onSearchClick={vi.fn()}
          title="New chat"
          sidebarCollapsed={false}
          onMenuClick={vi.fn()}
          messages={[]}
          busy={false}
          textSize="large"
          onTextSizeChange={onTextSizeChange}
        />
      </ThemeProvider>,
    );

    expect(screen.getByRole('button', { name: 'large text size' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows Questions only when there are at least three user messages', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
    const messages: Message[] = [
      { id: '1', role: 'user', content: 'First?' },
      { id: '2', role: 'assistant', content: 'Answer' },
      { id: '3', role: 'user', content: 'Second?' },
    ];
    const { rerender } = render(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} menuButtonRef={createRef<HTMLButtonElement>()} onSearchClick={vi.fn()} title="Chat" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={messages} />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );
    expect(screen.queryByRole('button', { name: 'Questions' })).not.toBeInTheDocument();

    rerender(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} menuButtonRef={createRef<HTMLButtonElement>()} onSearchClick={vi.fn()} title="Chat" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={[
          ...messages,
          { id: '4', role: 'user', content: 'Third?' },
        ]} />
      </ThemeProvider>,
    );
    expect(screen.getByRole('button', { name: 'Questions' })).toBeInTheDocument();
  });
});

describe('AppHeader account data export', () => {
  it('shows a busy state while exporting and downloads the JSON file', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );
    let resolveFetch!: (value: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const createObjectURL = vi.fn(() => 'blob:account-export');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });
    let downloadedName = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloadedName = this.download;
    });

    render(
      <ThemeProvider>
        <AppHeader menuButtonRef={createRef<HTMLButtonElement>()}
          title="New chat"
          sidebarCollapsed={false}
          onMenuClick={vi.fn()}
          onSearchClick={vi.fn()}
          textSize="default"
          onTextSizeChange={vi.fn()}
        />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    const exportPromise = userEvent.click(screen.getByRole('button', { name: 'Export my data' }));

    const busyButton = await screen.findByRole('button', { name: 'Exporting…' });
    expect(busyButton).toBeDisabled();

    resolveFetch(
      new Response('{"user":{},"chats":[]}', {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Content-Disposition': 'attachment; filename="quietchat-export-2026-12-23.json"',
        },
      }),
    );
    await exportPromise;

    expect(downloadedName).toBe('quietchat-export-2026-12-23.json');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:account-export');
    expect(screen.getByRole('button', { name: 'Export my data' })).toBeEnabled();
  });

  it('shows an error message when exporting fails', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false })),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ success: false, message: 'Export failed', error: { code: 'ERR', details: [] } }),
            {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            },
          ),
      ),
    );

    render(
      <ThemeProvider>
        <AppHeader menuButtonRef={createRef<HTMLButtonElement>()}
          title="New chat"
          sidebarCollapsed={false}
          onMenuClick={vi.fn()}
          onSearchClick={vi.fn()}
          textSize="default"
          onTextSizeChange={vi.fn()}
        />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    await userEvent.click(screen.getByRole('button', { name: 'Export my data' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Export failed');
  });
});

describe('AppHeader print', () => {
  it('disables Print chat when messages are empty', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));

    render(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="New chat" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={[]} busy={false} />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByRole('button', { name: 'Print chat' })).toBeDisabled();
  });

  it('disables Print chat while busy', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
    const messages: Message[] = [{ id: '1', role: 'user', content: 'Hello' }];

    render(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="New chat" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={messages} busy />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByRole('button', { name: 'Print chat' })).toBeDisabled();
  });

  it('enables Print chat when messages exist and the reply is not busy', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
    const messages: Message[] = [{ id: '1', role: 'user', content: 'Hello' }];

    render(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="New chat" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={messages} busy={false} />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    expect(screen.getByRole('button', { name: 'Print chat' })).toBeEnabled();
  });

  it('calls window.print exactly once when Print chat is clicked', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    const messages: Message[] = [{ id: '1', role: 'user', content: 'Hello' }];

    render(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="New chat" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={messages} busy={false} />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    await userEvent.click(screen.getByRole('button', { name: 'Print chat' }));

    expect(print).toHaveBeenCalledOnce();
  });
});
