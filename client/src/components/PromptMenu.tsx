import type { SavedPrompt } from '../api/prompts.ts';

type Props = {
  id: string;
  prompts: readonly SavedPrompt[];
  activeIndex: number;
  loading?: boolean;
  error?: string;
  onSelect: (prompt: SavedPrompt) => void;
  onHover: (index: number) => void;
  onRetry?: () => void;
};

/** The slash-command menu shown above the message box. */
export function PromptMenu({
  id,
  prompts,
  activeIndex,
  loading = false,
  error = '',
  onSelect,
  onHover,
  onRetry,
}: Props) {
  return (
    <div className="mx-auto mb-2 max-w-3xl px-2">
      <div className="overflow-hidden rounded-panel bg-surface shadow-lg">
        {loading ? (
          <p role="status" className="px-4 py-3 text-sm text-muted">
            Loading saved prompts…
          </p>
        ) : error ? (
          <div className="flex items-center gap-3 px-4 py-3">
            <p role="alert" className="flex-1 text-sm text-danger">
              {error}
            </p>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="rounded-full bg-field px-3 py-1.5 text-sm font-medium text-text hover:bg-hover"
              >
                Retry
              </button>
            )}
          </div>
        ) : prompts.length === 0 ? (
          <p role="status" className="px-4 py-3 text-sm text-muted">
            No saved prompts match. Create one on the Saved prompts page.
          </p>
        ) : (
          <ul id={id} role="listbox" aria-label="Saved prompts" className="max-h-64 overflow-y-auto py-1">
            {prompts.map((prompt, index) => (
              <li
                key={prompt.id}
                id={`${id}-option-${prompt.id}`}
                role="option"
                aria-selected={index === activeIndex}
                onMouseEnter={() => onHover(index)}
                onMouseDown={(event) => {
                  // Keep focus in the textarea so keyboard control keeps working.
                  event.preventDefault();
                  onSelect(prompt);
                }}
                className={`cursor-pointer px-4 py-2.5 ${index === activeIndex ? 'bg-accent-soft' : ''}`}
              >
                <span className="block text-sm font-medium text-text">/{prompt.name}</span>
                <span className="block truncate text-sm text-muted">{prompt.text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
