
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageList } from './MessageList.tsx';
import type { Message } from '../api/chats.ts';

const assistantMessage = (content: string): Message => ({
  id: 'assistant-1',
  role: 'assistant',
  content,
});

const userMessage = (
  content: string,
  id = 'user-1',
): Message => ({
  id,
  role: 'user',
  content,
});

function renderMessages(
  messages: Message[],
  options: {
    busy?: boolean;
    onEdit?: (messageId: string, content: string) => void;
  } = {},
) {
  return render(
    <MessageList
      messages={messages}
      busy={options.busy ?? false}
      activeTools={[]}
      onSuggestion={vi.fn()}
      onEdit={options.onEdit ?? vi.fn()}
    />,
  );
}

describe('MessageList Markdown rendering', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  it('renders assistant Markdown headings and bold text', () => {
    renderMessages([
      assistantMessage('# Hello\n\nThis is **important**.'),
    ]);

    expect(
      screen.getByRole('heading', { name: 'Hello' }),
    ).toBeInTheDocument();

    expect(screen.getByText('important').tagName).toBe('STRONG');
  });

  it('keeps user messages as plain text', () => {
    renderMessages([
      userMessage('# Hello **world**'),
    ]);

    expect(screen.getByText('# Hello **world**')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Hello world' }),
    ).not.toBeInTheDocument();
  });

  it('renders fenced code with syntax highlighting', () => {
    renderMessages([
      assistantMessage('```js\nconst answer = 42;\n```'),
    ]);

    const code = document.querySelector('pre code');

    expect(code).toBeInTheDocument();
    expect(code?.textContent).toContain('const answer = 42;');
    expect(code?.querySelector('.hljs-keyword')).toBeInTheDocument();
  });

  it('copies only the code from an individual code block', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    renderMessages([
      assistantMessage('Example:\n\n```js\nconst answer = 42;\n```'),
    ]);

    await user.click(screen.getByRole('button', { name: 'Copy code' }));

    expect(writeText).toHaveBeenCalledWith('const answer = 42;\n');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('allows copying code with the keyboard', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    renderMessages([
      assistantMessage('```js\nconst answer = 42;\n```'),
    ]);

    const copyButton = screen.getByRole('button', { name: 'Copy code' });

    copyButton.focus();
    await user.keyboard('{Enter}');

    expect(writeText).toHaveBeenCalledWith('const answer = 42;\n');
    expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('provides a separate copy button for each code block', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    renderMessages([
      assistantMessage(
        '```js\nconst first = 1;\n```\n\n```js\nconst second = 2;\n```',
      ),
    ]);

    const copyButtons = screen.getAllByRole('button', {
      name: 'Copy code',
    });

    expect(copyButtons).toHaveLength(2);

    await user.click(copyButtons[1]);

    expect(writeText).toHaveBeenCalledWith('const second = 2;\n');
  });

  it('does not render remote Markdown images', () => {
    const { container } = renderMessages([
      assistantMessage(
        'Here is an image: ![Remote image](https://example.com/tracking-image.png)',
      ),
    ]);

    expect(container.querySelector('img')).not.toBeInTheDocument();
  });

  it('does not render untrusted raw HTML', () => {
    renderMessages([
      assistantMessage('<img src=x onerror=alert(1)>'),
    ]);

    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Copy code' }),
    ).not.toBeInTheDocument();
  });
});

describe('MessageList message editing', () => {
  it('shows the edit action only for the latest user message', () => {
    renderMessages([
      userMessage('First message', 'user-1'),
      assistantMessage('First reply'),
      userMessage('Latest message', 'user-2'),
    ]);

    const editButtons = screen.getAllByRole('button', {
      name: /edit/i,
    });

    expect(editButtons).toHaveLength(1);
  });

  it('sends the edited message when Save and resend is clicked', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();

    renderMessages(
      [userMessage('Original message', 'user-1')],
      { onEdit },
    );

    await user.click(screen.getByRole('button', { name: /edit/i }));

    const editor = screen.getByRole('textbox');
    await user.clear(editor);
    await user.type(editor, 'Updated message');

    await user.click(
      screen.getByRole('button', { name: /save.*resend/i }),
    );

    expect(onEdit).toHaveBeenCalledWith('user-1', 'Updated message');
  });

  it('discards the draft when Cancel is clicked', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();

    renderMessages(
      [userMessage('Original message', 'user-1')],
      { onEdit },
    );

    await user.click(screen.getByRole('button', { name: /edit/i }));

    const editor = screen.getByRole('textbox');
    await user.clear(editor);
    await user.type(editor, 'Temporary draft');

    await user.click(screen.getByRole('button', { name: /cancel/i }));

    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.getByText('Original message')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('disables editing while a response is streaming', () => {
    renderMessages(
      [userMessage('Latest message', 'user-1')],
      { busy: true },
    );

    expect(
      screen.getByRole('button', { name: /edit/i }),
    ).toBeDisabled();
  });
});
