import { useEffect, useRef, type KeyboardEvent } from 'react';

type Props = {
  query: string;
  matchCount: number;
  activeIndex: number;
  onQueryChange: (value: string) => void;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
};

export function FindBar({
  query,
  matchCount,
  activeIndex,
  onQueryChange,
  onNext,
  onPrev,
  onClose,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  function handleContainerKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (event.shiftKey) onPrev();
      else onNext();
    }
  }

  const counterText = !query.trim()
    ? ''
    : matchCount === 0
      ? 'No matches'
      : `${activeIndex + 1} of ${matchCount}`;

  return (
    <div
      role="search"
      aria-label="Find in chat"
      onKeyDown={handleContainerKeyDown}
      className="flex w-full max-w-full flex-wrap items-center gap-1.5 rounded-2xl bg-field px-3 py-1.5 sm:w-auto sm:flex-nowrap sm:rounded-full"
    >
      <input
        ref={inputRef}
        type="search"
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        onKeyDown={handleInputKeyDown}
        placeholder="Find in chat"
        className="min-w-0 flex-1 bg-transparent text-xs text-text outline-none sm:w-44 sm:flex-initial"
      />
      {counterText && (
        <span aria-live="polite" className="shrink-0 text-[11px] text-muted">
          {counterText}
        </span>
      )}
      <div className="flex shrink-0 items-center gap-1">
        <button type="button" onClick={onPrev} disabled={matchCount === 0} aria-label="Previous match">
          ↑
        </button>
        <button type="button" onClick={onNext} disabled={matchCount === 0} aria-label="Next match">
          ↓
        </button>
        <button type="button" onClick={onClose} aria-label="Close find">
          ×
        </button>
      </div>
    </div>
  );
}