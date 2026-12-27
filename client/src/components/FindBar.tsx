import { useEffect, useRef } from 'react';
import type { KeyboardEvent } from 'react';

interface FindBarProps {
  query: string;
  matchCount: number;
  activeIndex: number;
  onQueryChange: (value: string) => void;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
}

export function FindBar({
  query,
  matchCount,
  activeIndex,
  onQueryChange,
  onNext,
  onPrev,
  onClose,
}: FindBarProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey) {
        onPrev();
      } else {
        onNext();
      }
    }
  };

  const countLabel =
    query.trim().length === 0
      ? ''
      : matchCount === 0
        ? 'No matches'
        : `${activeIndex + 1} of ${matchCount}`;

  return (
    <div
      role="search"
      aria-label="Find in chat"
      className="flex items-center gap-2 rounded-[var(--radius)] border border-[var(--hover)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] shadow-sm"
    >
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Find in chat..."
        aria-label="Find in chat"
        className="w-44 bg-transparent text-[var(--text)] placeholder:text-[var(--muted)] focus:outline-none sm:w-60"
      />

      {countLabel && (
        <span
          aria-live="polite"
          className="min-w-16 text-right text-xs text-[var(--muted)]"
        >
          {countLabel}
        </span>
      )}

      <button
        type="button"
        onClick={onPrev}
        disabled={matchCount === 0}
        aria-label="Previous match"
        title="Previous match (Shift+Enter)"
        className="rounded-lg px-2 py-1 text-[var(--text)] hover:bg-[var(--hover)] disabled:cursor-not-allowed disabled:opacity-40"
      >
        ↑
      </button>

      <button
        type="button"
        onClick={onNext}
        disabled={matchCount === 0}
        aria-label="Next match"
        title="Next match (Enter)"
        className="rounded-lg px-2 py-1 text-[var(--text)] hover:bg-[var(--hover)] disabled:cursor-not-allowed disabled:opacity-40"
      >
        ↓
      </button>

      <button
        type="button"
        onClick={onClose}
        aria-label="Close find in chat"
        title="Close (Esc)"
        className="rounded-lg px-2 py-1 text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)]"
      >
        ✕
      </button>
    </div>
  );
}
