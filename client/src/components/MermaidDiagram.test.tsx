import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../api/chats.ts';
import { ThemeProvider } from '../theme/ThemeProvider.tsx';
import { MessageList } from './MessageList.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';

type Drawing = { svg: string; width: number; height: number };

const mermaid = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock('mermaid', () => ({ default: mermaid }));

const FLOWCHART = 'flowchart LR\n  A[Login] --> B[Chat]';
const block = (code: string, language = 'mermaid') => `\`\`\`${language}\n${code}\n\`\`\``;
const drawing = (name: string): Drawing => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg"><title>${name}</title></svg>`, width: 300, height: 120 });

function chat(content: string, { id = '507f1f77bcf86cd799439011', busy = false } = {}) {
  const message: Message = { id, role: 'assistant', content };
  return (
    <ThemeProvider>
      <ThemeToggle />
      <MessageList messages={[message]} busy={busy} activeTools={[]} onSuggestion={vi.fn()} onBranch={vi.fn()} onRegenerate={vi.fn()} />
    </ThemeProvider>
  );
}

const diagram = () => screen.findByRole('img', { name: /diagram/i });
const svgOf = (image: HTMLElement) => decodeURIComponent(image.getAttribute('src')!.split(',').slice(1).join(','));

describe('Mermaid diagrams in answers', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mermaid.render.mockReset().mockResolvedValue(drawing('First'));
  });

  it('draws a finished mermaid block at its own size', async () => {
    render(chat(`Here it is:\n\n${block(FLOWCHART)}\n\nDone.`));

    const image = await diagram();
    expect(svgOf(image)).toContain('<title>First</title>');
    expect(image).toHaveAttribute('width', '300');
    expect(image).toHaveAttribute('height', '120');
    expect(screen.getByText('Done.')).toBeInTheDocument();
    expect(mermaid.render).toHaveBeenCalledTimes(1);
    expect(mermaid.render.mock.calls[0]![1]).toBe(FLOWCHART);
    expect(mermaid.render.mock.calls[0]![2].config).toMatchObject({ securityLevel: 'strict' });
  });

  it('switches between Diagram and Code with the keyboard, and copies the code', async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    render(chat(block(FLOWCHART)));
    await diagram();
    expect(screen.getByRole('button', { name: 'Diagram' })).toHaveAttribute('aria-pressed', 'true');

    screen.getByRole('button', { name: 'Code' }).focus();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    // Only the code's own download button is left, so the two can't be mixed up.
    expect(screen.queryByRole('link', { name: 'Download diagram' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Code' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(writeText).toHaveBeenCalledWith(`${FLOWCHART}\n`);

    screen.getByRole('button', { name: 'Diagram' }).focus();
    await user.keyboard(' ');
    expect(await diagram()).toBeInTheDocument();
    expect(mermaid.render).toHaveBeenCalledTimes(1);
  });

  it('downloads the diagram as an SVG file', async () => {
    render(chat(block(FLOWCHART)));
    const image = await diagram();

    const link = screen.getByRole('link', { name: 'Download diagram' });
    expect(link).toHaveAttribute('download', 'diagram.svg');
    expect(link).toHaveAttribute('href', image.getAttribute('src'));
  });

  it('downloads the light colors from the dark theme too, because files are usually opened on white', async () => {
    window.localStorage.setItem('theme', 'dark');
    mermaid.render.mockImplementation(async (_id: string, _code: string, options: { config: { theme: string } }) => drawing(options.config.theme));
    render(chat(block(FLOWCHART)));

    expect(svgOf(await diagram())).toContain('<title>dark</title>');
    const file = decodeURIComponent(screen.getByRole('link', { name: 'Download diagram' }).getAttribute('href')!);
    expect(file).toContain('<title>default</title>');
  });

  it('keeps a normal code block while the reply is streaming', async () => {
    const { rerender } = render(chat(block(FLOWCHART), { id: 'assistant-pending', busy: true }));
    expect(screen.getByText(/flowchart LR/)).toBeInTheDocument();
    await act(async () => {});
    expect(mermaid.render).not.toHaveBeenCalled();

    rerender(chat(block(FLOWCHART)));
    expect(await diagram()).toBeInTheDocument();
  });

  it('shows the code and a note when the diagram is invalid, and keeps the rest of the answer', async () => {
    mermaid.render.mockRejectedValue(new Error('Syntax error'));
    render(chat(`Before\n\n${block('flowchart LR\n  A -->')}\n\nAfter`));

    expect(await screen.findByText(/can’t be drawn/)).toBeInTheDocument();
    expect(screen.getByText(/A -->/)).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Diagram' })).not.toBeInTheDocument();
    expect(screen.getByText('Before')).toBeInTheDocument();
    expect(screen.getByText('After')).toBeInTheDocument();
  });

  it('redraws when the theme changes and ignores an older drawing that arrives late', async () => {
    const calls: { theme: string; finish: (value: Drawing) => void }[] = [];
    mermaid.render.mockImplementation((_id: string, _code: string, options: { config: { theme: string } }) =>
      new Promise<Drawing>((finish) => { calls.push({ theme: options.config.theme, finish }); }));
    render(chat(block(FLOWCHART)));
    await waitFor(() => expect(calls).toHaveLength(1));

    await userEvent.setup().click(screen.getByRole('button', { name: 'Switch to dark theme' }));
    // The dark theme draws twice: the light version for the file, then the dark one for the screen.
    await waitFor(() => expect(calls).toHaveLength(2));
    calls[1]!.finish(drawing('File'));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls.map(({ theme }) => theme)).toEqual(['default', 'default', 'dark']);
    await act(async () => calls[2]!.finish(drawing('Dark')));
    await act(async () => calls[0]!.finish(drawing('Too late')));

    expect(svgOf(await diagram())).toContain('<title>Dark</title>');
  });

  it('drops the old diagram and its file at once when a regenerated answer has other code', async () => {
    const { rerender } = render(chat(block(FLOWCHART)));
    await diagram();
    let finish!: (value: Drawing) => void;
    mermaid.render.mockReturnValue(new Promise<Drawing>((resolve) => { finish = resolve; }));

    // Regenerating keeps the id of the message and only replaces its content.
    rerender(chat(block('pie\n  "New" : 1')));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Download diagram' })).not.toBeInTheDocument();
    expect(screen.getByText(/"New" : 1/)).toBeInTheDocument();

    await waitFor(() => expect(mermaid.render).toHaveBeenCalledTimes(2));
    await act(async () => finish(drawing('Second')));
    expect(svgOf(await diagram())).toContain('<title>Second</title>');
  });

  it('keeps the chosen view and does not redraw when the next message is sent', async () => {
    const { rerender } = render(chat(block(FLOWCHART)));
    await diagram();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Code' }));

    rerender(chat(block(FLOWCHART), { busy: true }));

    expect(screen.getByRole('button', { name: 'Code' })).toHaveAttribute('aria-pressed', 'true');
    expect(mermaid.render).toHaveBeenCalledTimes(1);
  });

  it('draws up to 10,000 characters and leaves longer code as a code block', async () => {
    const code = (length: number) => 'pie\n'.padEnd(length, '%');
    const { unmount } = render(chat(block(code(10_000))));
    expect(await diagram()).toBeInTheDocument();
    unmount();
    mermaid.render.mockClear();

    render(chat(block(code(10_001))));
    await act(async () => {});
    expect(mermaid.render).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument();
  });

  it('accepts the language name in any case', async () => {
    render(chat(block(FLOWCHART, 'Mermaid')));
    expect(await diagram()).toBeInTheDocument();
  });

  it('leaves other languages alone', async () => {
    render(chat(block(FLOWCHART, 'text')));
    await act(async () => {});
    expect(mermaid.render).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument();
  });

  describe('with the real Mermaid', () => {
    const attack = 'flowchart LR\n  A["<img src=x onerror=alert(1)>"] --> B["<script>alert(1)</script>"]\n  click A href "javascript:alert(1)"';
    const loosen = '%%{init: {"securityLevel":"loose","htmlLabels":true,"flowchart":{"htmlLabels":true},"secure":[]}}%%\n';

    beforeEach(async () => {
      const real = await vi.importActual<typeof import('mermaid')>('mermaid');
      mermaid.render.mockImplementation(real.default.render);
      // jsdom has no canvas. Without one, Mermaid measures text with its own tables.
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    });

    // Vitest gives the mock only to the first of several imports made at once, so a mock can't be used here.
    it('draws several diagrams in one answer, each with its own id, next to an invalid one', async () => {
      render(chat([block('pie\n  "One" : 1'), block('pie\n  broken'), block('pie\n  "Two" : 1')].join('\n\n')));

      await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
      const svgs = screen.getAllByRole('img').map((image) => new DOMParser().parseFromString(svgOf(image), 'image/svg+xml').documentElement);
      expect(svgs[0]!.textContent).toContain('One');
      expect(svgs[1]!.textContent).toContain('Two');
      expect(svgs[0]!.id).not.toBe(svgs[1]!.id);
      expect(screen.getAllByText(/can’t be drawn/)).toHaveLength(1);
    });

    it.each([
      ['an init line', '%%{init: {"theme":"default"}}%%\n'],
      ['custom theme colors', '%%{init: {"theme":"base","themeVariables":{"primaryColor":"#ffffff","lineColor":"#000000"}}}%%\n'],
      ['front matter', '---\nconfig:\n  theme: forest\n---\n'],
    ])('keeps the dark theme of the app when the code asks for another one with %s', async (_name, header) => {
      window.localStorage.setItem('theme', 'dark');
      render(chat([block(FLOWCHART), block(header + FLOWCHART)].join('\n\n')));

      await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
      const [plain, withTheme] = screen.getAllByRole('img').map((image) => svgOf(image).replaceAll(/_r_\w+_/g, 'id'));
      expect(withTheme).toBe(plain);
    });

    // A mock can't prove that Mermaid's output is safe.
    it.each([
      ['a label with HTML and a javascript: link', attack],
      ['an init line that tries to turn the protection off', loosen + attack],
    ])('cannot run code from %s', async (_name, code) => {
      const { container } = render(chat(block(code)));
      const svg = new DOMParser().parseFromString(svgOf(await diagram()), 'image/svg+xml');

      expect(svg.querySelector('parsererror')).toBeNull();
      expect(svg.documentElement.textContent).toContain('onerror=alert(1)');
      expect(svg.querySelector('script, foreignObject, img, iframe')).toBeNull();
      for (const element of svg.querySelectorAll('*')) {
        for (const { name, value } of element.attributes) {
          expect(name).not.toMatch(/^on/i);
          expect(value).not.toMatch(/javascript:/i);
        }
      }
      // The SVG is only the source of an <img>. It must never become part of the page itself.
      expect(container.querySelector('svg.mermaid')).toBeNull();
    });
  });
});
