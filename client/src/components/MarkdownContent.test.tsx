import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { MarkdownContent } from './MarkdownContent.tsx';

describe('MarkdownContent', () => {
  it('keeps table alignment inside a keyboard-accessible scroll region', () => {
    render(<MarkdownContent content={'Name | Count\n:---: | ---:\nTea | 2'} />);
    const region = screen.getByRole('region', { name: 'Scrollable table' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).toHaveClass('overflow-x-auto');
    expect(region).toContainElement(screen.getByRole('table'));
    expect(screen.getByRole('columnheader', { name: 'Name' })).toHaveStyle({ textAlign: 'center' });
    expect(screen.getByRole('cell', { name: '2' })).toHaveStyle({ textAlign: 'right' });
  });

  it('renders disabled task checkboxes and strikethrough', () => {
    render(<MarkdownContent content={'- [x] ~~Draft~~\n- [ ] Review'} />);
    const [done, pending] = screen.getAllByRole('checkbox');
    expect(done).toBeChecked();
    expect(pending).not.toBeChecked();
    expect(done).toBeDisabled();
    expect(pending).toBeDisabled();
    expect(screen.getByText('Draft').tagName).toBe('DEL');
  });

  it('opens bare URLs and Markdown links safely in a new tab', () => {
    render(<MarkdownContent content="https://example.com and [docs](/docs)" />);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    }
  });

  it('only autolinks cited URLs in web search answers', () => {
    const sources = [{ title: 'Docs', url: 'https://example.com/docs', snippet: 'Guide' }];
    render(<MarkdownContent content="https://example.com/docs and https://example.com/other" sources={sources} />);
    expect(screen.getByRole('link')).toHaveAttribute('href', sources[0].url);
    expect(screen.getByText(/https:\/\/example.com\/other/)).toBeInTheDocument();
  });

  it('preserves an open chart data table on rerender', async () => {
    const content = '~~~chart\n' + JSON.stringify({ type: 'bar', title: 'Tea', labels: ['A'], series: [{ name: 'Count', values: [2] }] }) + '\n~~~';
    const { rerender } = render(<MarkdownContent content={content} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show data' }));
    rerender(<MarkdownContent content={content} sources={[]} />);
    expect(screen.getByRole('button', { name: 'Hide data' })).toBeInTheDocument();
  });

  it('keeps the language label out of copied highlighted code', async () => {
    const user = userEvent.setup();
    render(<MarkdownContent content={'~~~js\nconst n = 1;\n~~~'} />);
    expect(screen.getByText('js')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(await navigator.clipboard.readText()).toBe('const n = 1;\n');
  });

  it('handles an incomplete table and an unclosed fence while streaming', () => {
    const { rerender } = render(<MarkdownContent content={'| Name |\n| --'} />);
    rerender(<MarkdownContent content={'| Name |\n| --- |\n| Tea |\n\n~~~\nhello'} />);
    expect(screen.getByRole('cell')).toHaveTextContent('Tea');
    expect(screen.getByText('text')).toBeInTheDocument();
    expect(screen.getByText('hello').tagName).toBe('CODE');
  });

  it('does not create images or raw HTML elements', () => {
    const { container } = render(<MarkdownContent content="![alt](/image.png) <button>Test</button>" />);
    expect(container.querySelector('img, button')).toBeNull();
  });
});
