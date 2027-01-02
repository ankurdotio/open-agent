import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { QuoteButton } from './QuoteButton.tsx';

describe('QuoteButton', () => {
  it('renders at the supplied position', () => {
    render(<QuoteButton top={24} left={96} onQuote={vi.fn()} />);

    const button = screen.getByRole('button', { name: 'Quote' });

    expect(button).toHaveStyle({ top: '24px', left: '96px' });
  });

  it('calls onQuote when clicked', async () => {
    const onQuote = vi.fn();
    render(<QuoteButton top={24} left={96} onQuote={onQuote} />);

    await userEvent.setup().click(screen.getByRole('button', { name: 'Quote' }));

    expect(onQuote).toHaveBeenCalledOnce();
  });

  it('prevents mousedown from clearing the text selection', () => {
    render(<QuoteButton top={24} left={96} onQuote={vi.fn()} />);
    const button = screen.getByRole('button', { name: 'Quote' });
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });

    button.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
  });

  it('can be focused with Tab and activated with Enter', async () => {
    const onQuote = vi.fn();
    render(<QuoteButton top={24} left={96} onQuote={onQuote} />);
    const user = userEvent.setup();
    const button = screen.getByRole('button', { name: 'Quote' });

    await user.tab();
    expect(button).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(onQuote).toHaveBeenCalledOnce();
  });
});
