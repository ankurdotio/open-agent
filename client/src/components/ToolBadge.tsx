import type { ReactNode } from 'react';

export function toolLabel(name: string) {
  const words = name.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function StatusChip({ children, active = false }: { children: ReactNode; active?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-accent-soft px-3 py-1.5 text-xs font-medium text-accent">
      <span aria-hidden="true" className={`size-1.5 rounded-full bg-accent ${active ? 'motion-safe:animate-pulse' : ''}`} />
      {children}
    </span>
  );
}

export function ToolBadge({ name, status = 'finished' }: { name: string; status?: 'started' | 'finished' }) {
  return (
    <StatusChip active={status === 'started'}>
      {toolLabel(name)} · {status === 'started' ? 'running' : 'done'}
    </StatusChip>
  );
}
