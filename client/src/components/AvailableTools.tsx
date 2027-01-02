
import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { listTools } from '../api/tools.ts';
import type { Tool } from '../api/tools.ts';

export function AvailableTools() {
  const [tools, setTools] = useState<Tool[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [isOpen, setIsOpen] = useState(false);

  const detailsRef = useRef<HTMLDetailsElement>(null);

  async function loadTools() {
    if (loaded || loading) return;

    setLoading(true);
    setFailed(false);

    try {
      const result = await listTools();
      setTools(result);
      setLoaded(true);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  function handleToggle(event: SyntheticEvent<HTMLDetailsElement>) {
    const open = event.currentTarget.open;
    setIsOpen(open);

    if (open) {
      void loadTools();
    }
  }

  useEffect(() => {
    if (!isOpen) return;

    const scrollContainer = detailsRef.current?.closest('section');

    if (!scrollContainer) return;

    const animationFrame = requestAnimationFrame(() => {
      scrollContainer.scrollTo({
        top: scrollContainer.scrollHeight,
        behavior: 'smooth',
      });
    });

    return () => cancelAnimationFrame(animationFrame);
  }, [isOpen, loading, tools, failed]);

  return (
    <details
      ref={detailsRef}
      onToggle={handleToggle}
      className="mt-4 max-w-full rounded-card text-sm text-muted open:w-full open:max-w-xl open:border open:border-field open:bg-surface open:text-left"
    >
      <summary className="min-h-10 cursor-pointer rounded-card px-4 py-2.5 transition-colors hover:bg-hover hover:text-text">
        Available tools
      </summary>

      <div className="border-t border-field px-5 py-4">
        {loading && (
          <p className="text-sm text-muted" role="status">
            Loading tools...
          </p>
        )}

        {(failed || (loaded && tools.length === 0)) && (
          <ul>
            <li className="text-sm text-muted" role={failed ? 'alert' : undefined}>
              {failed ? 'Unable to load tools.' : 'No tools available.'}
            </li>
          </ul>
        )}

        {loaded && tools.length > 0 && (
          <ul className="space-y-4">
            {tools.map((tool) => (
              <li key={tool.name}>
                <p className="text-sm font-medium">{tool.name}</p>
                <p className="mt-1 text-sm text-muted">{tool.description}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}
