
import { useState, type SyntheticEvent } from 'react';
import { listTools } from '../api/tools.ts';
import type { Tool } from '../api/tools.ts';

export function AvailableTools() {
  const [tools, setTools] = useState<Tool[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);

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
    if (event.currentTarget.open) {
      void loadTools();
    }
  }

  return (
    <details
      onToggle={handleToggle}
      className="mt-8 w-full max-w-xl rounded-card border border-border bg-surface text-left"
    >
      <summary className="cursor-pointer px-5 py-4 text-sm font-medium transition-colors hover:bg-hover">
        Available tools
      </summary>

      <div className="border-t border-border px-5 py-4">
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
