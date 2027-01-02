import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../api/client.ts';
import { createShareLink, deleteShareLink, listShareLinks, type ShareLink } from '../api/share.ts';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';

type Props = {
  chatId: string;
  disabled?: boolean;
};

function errorMessage(reason: unknown): string {
  return reason instanceof ApiError ? reason.message : 'Unable to update the share link. Please try again.';
}

/**
 * Share button with a small panel: warns that anyone with the link may see
 * the chat, creates or refreshes the link, copies it, and can delete it.
 */
export function ShareChatButton({ chatId, disabled = false }: Props) {
  const [open, setOpen] = useState(false);
  const [link, setLink] = useState<ShareLink | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const panelRef = useRef<HTMLDivElement>(null);

  // A different chat has its own link, so never carry one across.
  useEffect(() => {
    setOpen(false);
    setLink(null);
    setCopied(false);
    setError('');
  }, [chatId]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  async function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    setOpen(true);
    setError('');
    setCopied(false);
    setLoading(true);
    try {
      const links = await listShareLinks();
      setLink(links.find((item) => item.chatId === chatId) ?? null);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setLoading(false);
    }
  }

  async function createOrRefresh() {
    setBusy(true);
    setError('');
    setCopied(false);
    try {
      setLink(await createShareLink(chatId));
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!link) return;
    setBusy(true);
    setError('');
    try {
      await deleteShareLink(link.shareId);
      setLink(null);
      setCopied(false);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  const shareUrl = link ? `${window.location.origin}${link.path}` : '';

  async function copy() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
    } catch {
      setError('Copy failed. Select the link and copy it manually.');
    }
  }

  return (
    <div ref={panelRef} className="relative inline-flex">
      <IconButton label="Share chat" onClick={() => void toggle()} disabled={disabled} aria-expanded={open}>
        <Icon name="share" />
      </IconButton>
      {open && (
        <div
          role="dialog"
          aria-label="Share this chat"
          className="absolute right-0 top-full z-20 mt-2 w-80 max-w-[calc(100vw-2rem)] space-y-3 rounded-panel bg-surface p-4 shadow-lg"
        >
          <p className="text-sm font-medium text-text">Share this chat</p>
          <p className="text-sm text-muted">
            Anyone with the link may see the shared content, without signing in. Messages you send after
            sharing stay private until you update the link.
          </p>
          {loading ? (
            <p role="status" className="text-sm text-muted">
              Checking for an existing link…
            </p>
          ) : link ? (
            <>
              <label className="block text-xs font-medium text-muted" htmlFor="share-link-url">
                Share link
              </label>
              <input
                id="share-link-url"
                readOnly
                value={shareUrl}
                onFocus={(event) => event.target.select()}
                className="w-full rounded-card border-0 bg-field px-3 py-2 text-sm text-text outline-none"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void copy()}
                  className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-text transition-colors hover:bg-accent-hover"
                >
                  {copied ? 'Copied' : 'Copy link'}
                </button>
                <button
                  type="button"
                  onClick={() => void createOrRefresh()}
                  disabled={busy}
                  className="rounded-full bg-field px-4 py-2 text-sm font-medium text-text transition-colors hover:bg-hover disabled:opacity-60"
                >
                  Update snapshot
                </button>
                <button
                  type="button"
                  onClick={() => void remove()}
                  disabled={busy}
                  className="rounded-full bg-field px-4 py-2 text-sm font-medium text-danger transition-colors hover:bg-hover disabled:opacity-60"
                >
                  Delete link
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              onClick={() => void createOrRefresh()}
              disabled={busy}
              className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-text transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {busy ? 'Creating…' : 'Create share link'}
            </button>
          )}
          {error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
