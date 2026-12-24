import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { deleteAllMemories, deleteMemory, getMemorySettings, listMemories, setMemoryEnabled, type Memory } from '../api/memories.ts';

export function MemoryPage() {
  const [memories, setMemories] = useState<Memory[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const mutationLock = useRef(false);

  function beginMutation() {
    if (busy || mutationLock.current) return false;
    mutationLock.current = true;
    setPending(true);
    setError('');
    setNotice('');
    return true;
  }

  function endMutation() {
    mutationLock.current = false;
    setPending(false);
  }

  useEffect(() => {
    Promise.all([listMemories(), getMemorySettings()])
      .then(([items, active]) => { setMemories(items); setEnabled(active); })
      .catch(() => setError('Unable to load memory settings. Please try again.'))
      .finally(() => setBusy(false));
  }, []);

  async function toggle() {
    if (!beginMutation()) return;
    try {
      const next = await setMemoryEnabled(!enabled);
      setEnabled(next);
    } catch {
      setError('Unable to update memory settings. Please try again.');
    } finally {
      endMutation();
    }
  }

  async function remove(id: string) {
    if (!beginMutation()) return;
    try {
      await deleteMemory(id);
      setMemories((items) => items.filter((item) => item.id !== id));
      setNotice('Memory deleted.');
    } catch {
      setError('Unable to delete this memory. Please try again.');
    } finally {
      endMutation();
    }
  }

  async function clearAll() {
    if (!window.confirm('Delete all saved memories? This cannot be undone.')) return;
    if (!beginMutation()) return;
    try {
      await deleteAllMemories();
      setMemories([]);
      setNotice('All memories deleted.');
    } catch {
      setError('Unable to delete memories. Please try again.');
    } finally {
      endMutation();
    }
  }

  return (
    <main className="min-h-dvh bg-background px-5 py-8 sm:px-10">
      <section className="mx-auto max-w-3xl">
        <Link to="/chats" className="text-sm text-muted hover:text-text">← Back to chats</Link>
        <h1 className="mt-6 font-display text-4xl">Manage memory</h1>
        <p className="mt-3 text-muted">Review and remove facts you asked QuietChat to remember.</p>
        <label className="mt-8 flex items-center justify-between gap-5 rounded-panel bg-surface p-5">
          <span><span className="block font-medium">Use saved memories</span><span className="mt-1 block text-sm text-muted">When off, saved facts are not added to chat context and new facts cannot be saved.</span></span>
          <input aria-label="Use saved memories" type="checkbox" checked={enabled} disabled={busy || pending} onChange={() => void toggle()} className="size-5 accent-accent" />
        </label>
        {error && <p role="alert" className="mt-5 text-danger">{error}</p>}
        {notice && <p role="status" className="mt-5 text-muted">{notice}</p>}
        <div className="mt-8 flex items-center justify-between">
          <h2 className="text-xl font-medium">Saved facts ({memories.length}/50)</h2>
          {memories.length > 0 && <button disabled={busy || pending} onClick={() => void clearAll()} className="rounded-full px-4 py-2 text-sm text-danger hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50">{pending ? 'Working…' : 'Delete all'}</button>}
        </div>
        {busy ? <p className="mt-5 text-muted">Loading memories…</p> : memories.length ? (
          <ul className="mt-4 space-y-3">{memories.map((memory) => <li key={memory.id} className="flex items-start justify-between gap-4 rounded-card bg-surface p-4">
            <p className="break-words">{memory.content}</p><button disabled={busy || pending} onClick={() => void remove(memory.id)} aria-label={`Delete memory: ${memory.content}`} className="shrink-0 rounded-full px-3 py-1 text-sm text-danger hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50">Delete</button>
          </li>)}</ul>
        ) : <p className="mt-4 rounded-card bg-surface p-5 text-muted">No saved memories yet. Ask the assistant to remember a short fact during a chat.</p>}
      </section>
    </main>
  );
}
