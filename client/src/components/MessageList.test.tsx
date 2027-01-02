import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MessageList } from './MessageList.tsx';
import type { Message } from '../api/chats.ts';

const assistantMessage = (content: string): Message => ({
  id: '507f1f77bcf86cd799439011',
  role: 'assistant',
  content,
});

const userMessage = (content: string): Message => ({
  id: '507f1f77bcf86cd799439012',
  role: 'user',
  content,
});

function renderMessages(
  messages: Message[],
  onBranch = vi.fn(),
  busy = false,
  onRegenerate = vi.fn(),
  userName?: string,
  onQuote?: (quote: string) => void,
) {
  return render(
    <MessageList
      messages={messages}
      busy={busy}
      activeTools={[]}
      userName={userName}
      onSuggestion={vi.fn()}
      onBranch={onBranch}
      onRegenerate={onRegenerate}
      onQuote={onQuote}
    />,
  );
}

function makeSelection(
  anchorNode: Node,
  focusNode: Node,
  text: string,
  isCollapsed = false,
): Selection {
  const range = {
    getBoundingClientRect: () => ({ bottom: 40, left: 20 } as DOMRect),
  } as Range;
  const selection = Object.create(Selection.prototype) as Selection;
  Object.defineProperties(selection, {
    anchorNode: { configurable: true, value: anchorNode },
    focusNode: { configurable: true, value: focusNode },
    isCollapsed: { configurable: true, value: isCollapsed },
    rangeCount: { configurable: true, value: isCollapsed ? 0 : 1 },
    toString: { configurable: true, value: () => text },
    getRangeAt: { configurable: true, value: () => range },
  });
  return selection;
}

function dispatchSelectionChange(selection: Selection) {
  vi.spyOn(window, 'getSelection').mockReturnValue(selection);
  fireEvent(document, new Event('selectionchange'));
}

describe('MessageList', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  describe('greeting', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it.each([
      [0, 'Good Morning'],
      [11, 'Good Morning'],
      [12, 'Good Afternoon'],
      [16, 'Good Afternoon'],
      [17, 'Good Evening'],
      [19, 'Good Evening'],
      [20, 'Good Night'],
      [23, 'Good Night'],
    ])('shows the correct greeting at hour %i', (hour, greeting) => {
      vi.setSystemTime(new Date(2026, 0, 1, hour, 0));

      renderMessages([], undefined, false, undefined, 'Student');

      expect(
        screen.getByRole('heading', { name: `${greeting}, Student` }),
      ).toBeInTheDocument();
    });

    it('shows the username after the greeting', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 11, 59));

      renderMessages([], undefined, false, undefined, 'Student');

      expect(
        screen.getByRole('heading', { name: 'Good Morning, Student' }),
      ).toBeInTheDocument();
    });

    it('shows the fallback heading when there is no username', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 11, 59));

      renderMessages([]);

      expect(
        screen.getByRole('heading', { name: 'What would you like to explore?' }),
      ).toBeInTheDocument();
    });

    it('changes from Good Morning to Good Afternoon after noon', () => {
      vi.setSystemTime(new Date(2026, 0, 1, 11, 59, 30));
      renderMessages([], undefined, false, undefined, 'Student');

      expect(
        screen.getByRole('heading', { name: 'Good Morning, Student' }),
      ).toBeInTheDocument();

      vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 30));
      act(() => {
        vi.advanceTimersByTime(60_000);
      });

      expect(
        screen.getByRole('heading', { name: 'Good Afternoon, Student' }),
      ).toBeInTheDocument();
    });

    it('uses the weekday reminder on Monday', () => {
      vi.setSystemTime(new Date(2026, 0, 5, 10, 0));
      renderMessages([]);

      expect(
        screen.getByText('A fresh weekday — what will you focus on?'),
      ).toBeInTheDocument();
    });

    it('uses the weekend reminder on Saturday', () => {
      vi.setSystemTime(new Date(2026, 0, 3, 10, 0));
      renderMessages([]);

      expect(
        screen.getByText('Happy weekend — take it easy.'),
      ).toBeInTheDocument();
    });

    it('shows the standard greeting when the weekend alternative is not selected', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.9);
      vi.setSystemTime(new Date(2026, 0, 3, 10, 0));

      renderMessages([], undefined, false, undefined, 'Student');

      expect(
        screen.getByRole('heading', { name: 'Good Morning, Student' }),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Happy weekend — take it easy.'),
      ).toBeInTheDocument();
    });

    it('shows the weekend alternative when selected', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0.1);
      vi.setSystemTime(new Date(2026, 0, 3, 10, 0));

      renderMessages([], undefined, false, undefined, 'Student');

      expect(
        screen.getByRole('heading', { name: 'Happy weekend, Student' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByText('Happy weekend — take it easy.'),
      ).not.toBeInTheDocument();
    });

    it('keeps the weekend alternative choice stable across rerenders', () => {
      const random = vi.spyOn(Math, 'random').mockReturnValue(0.1);
      vi.setSystemTime(new Date(2026, 0, 3, 10, 0));
      const view = renderMessages([], undefined, false, undefined, 'Student');

      random.mockReturnValue(0.9);
      view.rerender(
        <MessageList
          messages={[]}
          busy={false}
          activeTools={[]}
          onBranch={vi.fn()}
          userName="Student"
          onSuggestion={vi.fn()}
          onRegenerate={vi.fn()}
        />,
      );

      expect(
        screen.getByRole('heading', { name: 'Happy weekend, Student' }),
      ).toBeInTheDocument();
      expect(random).toHaveBeenCalledTimes(1);
    });

    it('does not start the minute timer while a conversation is displayed', () => {
      const interval = vi.spyOn(window, 'setInterval');

      renderMessages([assistantMessage('Hello')]);

      expect(interval).not.toHaveBeenCalled();
    });
  });

  it('copies the complete raw assistant message', async () => {
    const content = 'Here is **some code**:\n\n```js\nconst x = 10;\n```';

    renderMessages([assistantMessage(content)]);

    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }));

    expect(
      await screen.findByRole('button', {
        name: 'Copied',
      }),
    ).toBeInTheDocument();

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(content);
  });

  it('resets the copied confirmation after two seconds', async () => {
    vi.useFakeTimers();

    try {
      renderMessages([assistantMessage('Hello world')]);

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Copy message' }));
      });

      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(1999);
      });

      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(1);
      });

      expect(screen.getByRole('button', { name: 'Copy message' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows an error when clipboard access fails', async () => {
    vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error('Clipboard access denied'));

    renderMessages([assistantMessage('Hello world')]);

    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not copy. Please try again.');

    expect(screen.getByRole('button', { name: 'Copy message' })).toBeInTheDocument();
  });

  it('does not show a copy button for a streaming assistant message', () => {
    renderMessages(
      [
        {
          id: 'assistant-pending',
          role: 'assistant',
          content: 'This answer is still streaming...',
        },
      ],
      vi.fn(),
      true,
    );

    expect(screen.queryByRole('button', { name: 'Copy message' })).not.toBeInTheDocument();
  });

  it('copies the complete user message', async () => {
    renderMessages([userMessage('What is React?')]);
    fireEvent.click(screen.getByRole('button', { name: 'Copy message' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('What is React?');
  });

  it('renders assistant Markdown headings and bold text', () => {
    renderMessages([assistantMessage('# Hello\n\nThis is **important**.')]);

    expect(screen.getByRole('heading', { name: 'Hello' })).toBeInTheDocument();

    expect(screen.getByText('important').tagName).toBe('STRONG');
  });

  it('renders inline mathematical expressions', () => {
    const { container } = renderMessages([assistantMessage('The formula is \\(x^2 + y^2 = z^2\\).')]);

    expect(container.querySelector('.katex')).toBeInTheDocument();
    expect(container.querySelector('.katex-display')).not.toBeInTheDocument();
  });

  it('keeps single-dollar currency as plain text', () => {
    const { container } = renderMessages([assistantMessage('It costs $5 and $10.')]);
    expect(screen.getByText('It costs $5 and $10.')).toBeInTheDocument();
    expect(container.querySelector('.katex')).not.toBeInTheDocument();
  });

  it('renders block mathematical expressions', () => {
    const { container } = renderMessages([assistantMessage('Formula:\n\n\\[x^2 + y^2 = z^2\\]')]);

    expect(container.querySelector('.katex-display')).toBeInTheDocument();
  });

  it('does not crash when rendering malformed mathematical expressions', () => {
    expect(() => renderMessages([assistantMessage('Invalid formula: \\[\\frac{1}{\\]')])).not.toThrow();
  });

  it('handles incomplete mathematical expressions during streaming', () => {
    expect(() => renderMessages([assistantMessage('The formula is \\(x^2 +')])).not.toThrow();
  });

  it('renders mathematical expressions after streaming completes', () => {
    const { rerender, container } = renderMessages([assistantMessage('The formula is \\(x^2 +')]);

    expect(container.querySelector('.katex')).not.toBeInTheDocument();

    rerender(
      <MessageList
        messages={[assistantMessage('The formula is \\(x^2 + y^2\\).')]}
        busy={false}
        activeTools={[]}
        onSuggestion={vi.fn()}
        onBranch={vi.fn()}
        onRegenerate={vi.fn()}
      />,
    );

    expect(container.querySelector('.katex')).toBeInTheDocument();
  });

  it('keeps user messages as plain text', () => {
    renderMessages([userMessage('# Hello **world**')]);

    expect(screen.getByText('# Hello **world**')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Hello world' }),
    ).not.toBeInTheDocument();
  });

  it('renders fenced code with syntax highlighting', () => {
    renderMessages([assistantMessage('```js\nconst answer = 42;\n```')]);

    const code = document.querySelector('pre code');

    expect(code).toBeInTheDocument();
    expect(code?.textContent).toContain('const answer = 42;');
    expect(code?.querySelector('.hljs-keyword')).toBeInTheDocument();
  });

  it('renders chart fences in finished assistant messages', () => {
    const chart = JSON.stringify({
      type: 'bar',
      title: 'Population',
      labels: ['A', 'B'],
      series: [{ name: 'People', values: [10, 20] }],
    });
    renderMessages([assistantMessage(`\`\`\`chart\n${chart}\n\`\`\``)]);

    expect(screen.getByRole('img', { name: 'Bar chart: Population' })).toBeInTheDocument();
  });

  it('shows a placeholder for chart fences in a streaming assistant message', () => {
    renderMessages(
      [
        {
          id: 'assistant-pending',
          role: 'assistant',
          content: '```chart\n{"type":"bar"}\n```',
        },
      ],
      vi.fn(),
      true,
    );

    expect(screen.getByRole('status', { name: 'Chart loading' })).toBeInTheDocument();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('does not render chart fences from user messages', () => {
    renderMessages([
      userMessage(
        '```chart\n{"type":"bar","title":"Population","labels":["A"],"series":[{"name":"People","values":[1]}]}\n```',
      ),
    ]);

    expect(screen.queryByRole('img', { name: 'Bar chart: Population' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show data' })).not.toBeInTheDocument();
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
      assistantMessage('Here is an image: ![Remote image](https://example.com/tracking-image.png)'),
    ]);

    expect(container.querySelector('img')).not.toBeInTheDocument();
  });

  it('does not render untrusted raw HTML', () => {
    renderMessages([assistantMessage('<img src=x onerror=alert(1)>')]);

    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Copy code' }),
    ).not.toBeInTheDocument();
  });
});

describe('MessageList branching', () => {
  it('branches from a user message', async () => {
    const user = userEvent.setup();
    const onBranch = vi.fn();

    renderMessages([userMessage('Hello')], onBranch);

    await user.click(
      screen.getByRole('button', { name: 'Branch from this message' }),
    );

    expect(onBranch).toHaveBeenCalledWith('507f1f77bcf86cd799439012');
  });

  it('branches from an assistant message', async () => {
    const user = userEvent.setup();
    const onBranch = vi.fn();

    renderMessages([assistantMessage('Hello')], onBranch);

    await user.click(
      screen.getByRole('button', { name: 'Branch from this message' }),
    );

    expect(onBranch).toHaveBeenCalledWith('507f1f77bcf86cd799439011');
  });

  it('hides branch buttons while a response is generating', () => {
    renderMessages(
      [
        userMessage('Hello'),
        assistantMessage('Response'),
      ],
      vi.fn(),
      true,
    );

    expect(
      screen.queryByRole('button', { name: 'Branch from this message' }),
    ).not.toBeInTheDocument();
  });
});

describe('MessageList regeneration', () => {
  it('shows regenerate for the latest assistant response', () => {
    renderMessages([
      userMessage('Hello'),
      assistantMessage('Response'),
    ]);

    expect(
      screen.getByRole('button', { name: 'Regenerate answer' }),
    ).toBeInTheDocument();
  });

  it('calls onRegenerate with the latest assistant message ID', async () => {
    const user = userEvent.setup();
    const onRegenerate = vi.fn();

    renderMessages(
      [
        userMessage('Hello'),
        assistantMessage('Response'),
      ],
      vi.fn(),
      false,
      onRegenerate,
    );

    await user.click(
      screen.getByRole('button', { name: 'Regenerate answer' }),
    );

    expect(onRegenerate).toHaveBeenCalledWith('507f1f77bcf86cd799439011');
  });

  it('does not show regenerate while a response is generating', () => {
    renderMessages(
      [
        userMessage('Hello'),
        assistantMessage('Response'),
      ],
      vi.fn(),
      true,
    );

    expect(
      screen.queryByRole('button', { name: 'Regenerate answer' }),
    ).not.toBeInTheDocument();
  });

    it('renders source links below the assistant message', () => {
    renderMessages([
      {
        ...assistantMessage('The weather is 25°C.'),
        sources: [
          {
            title: 'Open-Meteo Forecast API',
            url: 'https://api.open-meteo.com/',
          },
          {
            title: 'Open-Meteo Geocoding API',
            url: 'https://geocoding-api.open-meteo.com/',
          },
        ],
      },
    ]);

    expect(screen.getByText('Sources:')).toBeInTheDocument();

    const forecastLink = screen.getByRole('link', {
      name: 'Open-Meteo Forecast API',
    });

    expect(forecastLink).toHaveAttribute(
      'href',
      'https://api.open-meteo.com/',
    );
    expect(forecastLink).toHaveAttribute('target', '_blank');
    expect(forecastLink).toHaveAttribute('rel', 'noopener noreferrer');

    expect(
      screen.getByRole('link', { name: 'Open-Meteo Geocoding API' }),
    ).toBeInTheDocument();
  });

  it('does not render sources when the sources array is empty', () => {
    renderMessages([
      {
        ...assistantMessage('Hello there.'),
        sources: [],
      },
    ]);

    expect(screen.queryByText('Sources:')).not.toBeInTheDocument();
  });

  it('does not render sources when they are missing', () => {
    renderMessages([
      assistantMessage('Hello there.'),
    ]);

    expect(screen.queryByText('Sources:')).not.toBeInTheDocument();
  });

  it('does not render sources for user messages', () => {
    renderMessages([
      {
        ...userMessage('Hello'),
        sources: [
          {
            title: 'Example Source',
            url: 'https://example.com/',
          },
        ],
      },
    ]);

    expect(screen.queryByText('Sources:')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Example Source' }),
    ).not.toBeInTheDocument();
  });
});

describe('MessageList tool steps', () => {
  it('shows saved tool steps collapsed by default and expands them on click', async () => {
    const user = userEvent.setup();
    renderMessages([
      {
        ...assistantMessage('The result is 4.'),
        toolsUsed: ['calculator', 'get_current_weather'],
        toolSteps: [
          { name: 'calculator', input: 'expression: 2 + 2' },
          { name: 'get_current_weather', input: 'place: Pune' },
        ],
      },
    ]);

    const toggle = screen.getByRole('button', { name: 'Used 2 tools' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('expression: 2 + 2')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await user.click(toggle);

    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Calculator')).toBeInTheDocument();
    expect(screen.getByText('expression: 2 + 2')).toBeInTheDocument();
    expect(screen.getByText('Get current weather')).toBeInTheDocument();
    expect(screen.getByText('place: Pune')).toBeInTheDocument();
    expect(document.getElementById(toggle.getAttribute('aria-controls') ?? '')).toHaveClass('tool-steps-panel');
  });

  it('toggles the tool steps panel with the keyboard', async () => {
    const user = userEvent.setup();
    renderMessages([
      {
        ...assistantMessage('Ready.'),
        toolSteps: [{ name: 'calculator', input: 'expression: 7 * 6' }],
      },
    ]);

    const toggle = screen.getByRole('button', { name: 'Used 1 tool' });
    toggle.focus();
    await user.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('expression: 7 * 6')).toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('expression: 7 * 6')).not.toBeInTheDocument();
  });

  it('shows a spinner on a tool step while it is running', async () => {
    const user = userEvent.setup();
    render(
      <MessageList
        messages={[{ id: 'assistant-pending', role: 'assistant', content: '' }]}
        busy
        activeTools={[{ id: 'call-1', name: 'get_current_weather', status: 'started' }]}
        onSuggestion={vi.fn()}
        onBranch={vi.fn()}
        onRegenerate={vi.fn()}
      />,
    );

    const toggle = screen.getByRole('button', { name: 'Using 1 tool' });
    await user.click(toggle);

    expect(screen.getByText('Get current weather')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Get current weather running' })).toBeInTheDocument();
  });

  it('keeps rendering legacy messages that only have toolsUsed', () => {
    renderMessages([
      { ...assistantMessage('Old answer.'), toolsUsed: ['calculator'] },
    ]);

    expect(screen.getByText('Calculator · done')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Used 1 tool' })).not.toBeInTheDocument();
  });
});
describe('MessageList web search sources', () => {
  it('renders persisted sources as clickable citations', () => {
    renderMessages([
      {
        ...assistantMessage('Answer [1](https://example.com/one).'),
        sources: [{ title: 'Example source', url: 'https://example.com/one', snippet: 'Useful snippet' }],
      },
    ]);
    const link = screen.getByRole('link', { name: '[1] Example source' });
    expect(link).toHaveAttribute('href', 'https://example.com/one');
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.getByText('Useful snippet')).toBeInTheDocument();
  });

  it('does not render non-source links as clickable on web answers', () => {
    renderMessages([
      {
        ...assistantMessage(
          'Real [1](https://example.com/one). Auto <https://evil.example/a> ' +
            'Titled [2](https://evil.example/a "Title") Ref [3][s].\n\n[s]: https://evil.example/a',
        ),
        sources: [{ title: 'Example source', url: 'https://example.com/one', snippet: 'Useful snippet' }],
      },
    ]);
    const links = screen.getAllByRole('link');
    expect(links.every((link) => link.getAttribute('href') === 'https://example.com/one')).toBe(true);
  });
});

describe('MessageList quote selection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the button for a selection in one finished assistant answer and passes the quote on click', async () => {
    const onQuote = vi.fn();
    renderMessages(
      [assistantMessage('Quote this answer')],
      undefined,
      false,
      undefined,
      undefined,
      onQuote,
    );
    const answer = screen.getByText('Quote this answer');

    dispatchSelectionChange(makeSelection(answer, answer, 'Quote this answer'));

    const button = screen.getByRole('button', { name: 'Quote' });
    expect(button).toHaveStyle({ top: '48px', left: '20px' });

    await userEvent.setup().click(button);

    expect(onQuote).toHaveBeenCalledWith('Quote this answer');
    expect(screen.queryByRole('button', { name: 'Quote' })).not.toBeInTheDocument();
  });

  it('does not show the button for a user message selection', () => {
    renderMessages(
      [userMessage('User message')],
      undefined,
      false,
      undefined,
      undefined,
      vi.fn(),
    );
    const message = screen.getByText('User message');

    dispatchSelectionChange(makeSelection(message, message, 'User message'));

    expect(screen.queryByRole('button', { name: 'Quote' })).not.toBeInTheDocument();
  });

  it('does not show the button when the selection crosses assistant answers', () => {
    const first = { ...assistantMessage('First answer'), id: 'assistant-one' };
    const second = { ...assistantMessage('Second answer'), id: 'assistant-two' };
    renderMessages([first, second], undefined, false, undefined, undefined, vi.fn());

    dispatchSelectionChange(makeSelection(
      screen.getByText('First answer'),
      screen.getByText('Second answer'),
      'First answer Second answer',
    ));

    expect(screen.queryByRole('button', { name: 'Quote' })).not.toBeInTheDocument();
  });

  it('does not show the button for a pending assistant message', () => {
    const pending = { ...assistantMessage('Still generating'), id: 'assistant-pending' };
    renderMessages([pending], undefined, true, undefined, undefined, vi.fn());
    const answer = screen.getByText('Still generating');

    dispatchSelectionChange(makeSelection(answer, answer, 'Still generating'));

    expect(screen.queryByRole('button', { name: 'Quote' })).not.toBeInTheDocument();
  });

  it('hides the button when the selection is cleared or the chat scrolls', () => {
    renderMessages(
      [assistantMessage('Quote this answer')],
      undefined,
      false,
      undefined,
      undefined,
      vi.fn(),
    );
    const answer = screen.getByText('Quote this answer');
    const selected = makeSelection(answer, answer, 'Quote this answer');
    const getSelection = vi.spyOn(window, 'getSelection').mockReturnValue(selected);

    fireEvent(document, new Event('selectionchange'));
    expect(screen.getByRole('button', { name: 'Quote' })).toBeInTheDocument();

    getSelection.mockReturnValue(makeSelection(answer, answer, '', true));
    fireEvent(document, new Event('selectionchange'));
    expect(screen.queryByRole('button', { name: 'Quote' })).not.toBeInTheDocument();

    getSelection.mockReturnValue(selected);
    fireEvent(document, new Event('selectionchange'));
    expect(screen.getByRole('button', { name: 'Quote' })).toBeInTheDocument();

    fireEvent.scroll(document);
    expect(screen.queryByRole('button', { name: 'Quote' })).not.toBeInTheDocument();
  });
});


describe('MessageList feedback', () => {
  it('shows feedback buttons only under saved, finished answers', () => {
    render(
      <MemoryRouter initialEntries={['/chats/chat-1']}>
        <Routes>
          <Route
            path="/chats/:chatId"
            element={
              <MessageList
                messages={[
                  userMessage('Hi'),
                  { ...assistantMessage('Hello!'), id: '507f1f77bcf86cd799439011' },
                  { id: '507f1f77bcf86cd799439012', role: 'assistant', content: 'Stopped', stopped: true },
                  { id: 'temporary-id', role: 'assistant', content: 'Not saved' },
                  { id: 'assistant-pending', role: 'assistant', content: 'Still wri' },
                ]}
                busy
                activeTools={[]}
                onSuggestion={vi.fn()}
                onBranch={vi.fn()}
                onRegenerate={vi.fn()}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getAllByRole('button', { name: 'Good answer' })).toHaveLength(1);
  });

  it('shows the branch button next to the feedback buttons', () => {
    const answer = { ...assistantMessage('Hello!'), id: '507f1f77bcf86cd799439011' };
    render(
      <MemoryRouter initialEntries={['/chats/chat-1']}>
        <Routes>
          <Route
            path="/chats/:chatId"
            element={
              <MessageList
                messages={[answer]}
                busy={false}
                activeTools={[]}
                onSuggestion={vi.fn()}
                onBranch={vi.fn()}
                onRegenerate={vi.fn()}
              />
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByRole('button', { name: 'Good answer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bad answer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Branch from this message' })).toBeInTheDocument();
  });
});
