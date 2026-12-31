import { createRef } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../api/chats.ts';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';
import { AppHeader } from './AppHeader.tsx';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('reveals secondary actions and returns keyboard focus when dismissed', async () => {
  const user = userEvent.setup();
  render(
    <ThemeProvider>
      <AppHeader title="New chat" sidebarCollapsed={false} onMenuClick={vi.fn()}
        onSearchClick={vi.fn()} textSize="default" onTextSizeChange={vi.fn()} />
    </ThemeProvider>,
    { wrapper: MemoryRouter },
  );
  const more = screen.getByRole('button', { name: 'More actions' });
  expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();

  more.focus();
  await user.keyboard('{Enter}');
  expect(more).toHaveAttribute('aria-expanded', 'true');
  screen.getByRole('link', { name: 'Settings' }).focus();
  await user.keyboard('{Escape}');

  expect(screen.queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument();
  expect(more).toHaveFocus();
});

it('opens custom instructions from More actions and restores focus on close', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url !== '/api/auth/me/instructions') throw new Error(`Unexpected request: ${url}`);
    return Response.json({
      success: true,
      message: 'Loaded',
      data: { instructions: { about: 'I study computer science.', style: '' } },
    });
  }));
  const user = userEvent.setup();
  render(
    <ThemeProvider>
      <AppHeader title="New chat" sidebarCollapsed={false} onMenuClick={vi.fn()}
        onSearchClick={vi.fn()} textSize="default" onTextSizeChange={vi.fn()} />
    </ThemeProvider>,
    { wrapper: MemoryRouter },
  );

  const more = screen.getByRole('button', { name: 'More actions' });
  await user.click(more);
  await user.click(screen.getByRole('button', { name: 'Custom instructions' }));

  expect(more).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByRole('dialog', { name: 'Custom instructions' })).toBeInTheDocument();
  const about = screen.getByRole('textbox', { name: 'About you' });
  await waitFor(() => expect(about).toHaveFocus());
  expect(about).toHaveValue('I study computer science.');

  await user.keyboard('{Escape}');

  expect(screen.queryByRole('dialog', { name: 'Custom instructions' })).not.toBeInTheDocument();
  expect(more).toHaveFocus();
});

describe('AppHeader export', () => {
  it('disables export when there are no messages or a reply is streaming', async () => {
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

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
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

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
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

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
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

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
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

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await userEvent.click(screen.getByRole('button', { name: 'Export my data' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Export failed');
  });
});

describe('AppHeader print', () => {
  it('disables Print chat when messages are empty', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));

    render(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="New chat" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={[]} busy={false} />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.getByRole('button', { name: 'Print chat' })).toBeDisabled();
  });

  it('disables Print chat while busy', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
    const messages: Message[] = [{ id: '1', role: 'user', content: 'Hello' }];

    render(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="New chat" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={messages} busy />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    expect(screen.getByRole('button', { name: 'Print chat' })).toBeDisabled();
  });

  it('enables Print chat when messages exist and the reply is not busy', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
    const messages: Message[] = [{ id: '1', role: 'user', content: 'Hello' }];

    render(
      <ThemeProvider>
        <AppHeader textSize="default" onTextSizeChange={vi.fn()} onSearchClick={vi.fn()} title="New chat" sidebarCollapsed={false} onMenuClick={vi.fn()} messages={messages} busy={false} />
      </ThemeProvider>,
      { wrapper: MemoryRouter },
    );

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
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

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    await userEvent.click(screen.getByRole('button', { name: 'Print chat' }));

    expect(print).toHaveBeenCalledOnce();
  });
});
