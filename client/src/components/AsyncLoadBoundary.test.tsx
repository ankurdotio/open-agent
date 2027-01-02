import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AsyncLoadBoundary } from './AsyncLoadBoundary.tsx';

function BrokenPage(): never {
  throw new Error('Chunk unavailable');
}

describe('AsyncLoadBoundary', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows an accessible reload recovery when a child fails to render', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    render(
      <AsyncLoadBoundary label="flashcards page">
        <BrokenPage />
      </AsyncLoadBoundary>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent('Unable to load flashcards page');
    expect(screen.getByRole('button', { name: 'Reload application' })).toBeInTheDocument();
  });
});
