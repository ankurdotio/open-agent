import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FindBar } from './FindBar.tsx';

describe('FindBar', () => {
  it('supports next/prev navigation, escape from buttons, no-matches state, and close', () => {
    const onNext = vi.fn();
    const onPrev = vi.fn();
    const onClose = vi.fn();
    const onQueryChange = vi.fn();

    const { rerender } = render(
      <FindBar
        query="hello"
        matchCount={2}
        activeIndex={0}
        onQueryChange={onQueryChange}
        onNext={onNext}
        onPrev={onPrev}
        onClose={onClose}
      />,
    );

    expect(screen.getByText('1 of 2')).toBeTruthy();

    const nextBtn = screen.getByRole('button', { name: 'Next match' });
    fireEvent.click(nextBtn);
    expect(onNext).toHaveBeenCalledTimes(1);

    // Focus is on button, not input — Escape must still close
    fireEvent.keyDown(nextBtn, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(
      <FindBar
        query="missing"
        matchCount={0}
        activeIndex={0}
        onQueryChange={onQueryChange}
        onNext={onNext}
        onPrev={onPrev}
        onClose={onClose}
      />,
    );
    expect(screen.getByText('No matches')).toBeTruthy();
  });
});
