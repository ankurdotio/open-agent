import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import { getSharedChat, type SharedChat } from '../api/share.ts';
import { MarkdownContent } from '../components/MarkdownContent.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';

/** Keeps shared chats out of search engines while the page is open. */
function useNoindex() {
  useEffect(() => {
    let meta = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const created = !meta;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'robots';
      document.head.appendChild(meta);
    }
    const previous = meta.content;
    meta.content = 'noindex';
    return () => {
      if (created) meta.remove();
      else meta.content = previous;
    };
  }, []);
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
}

/** Public read-only view of a shared chat snapshot. No sign-in needed. */
export function SharedChatPage() {
  const { shareId = '' } = useParams();
  const [sharedChat, setSharedChat] = useState<SharedChat | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notFound, setNotFound] = useState(false);
  useNoindex();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setNotFound(false);
    getSharedChat(shareId)
      .then((loaded) => {
        if (!cancelled) setSharedChat(loaded);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        if (reason instanceof ApiError && reason.status === 404) setNotFound(true);
        else setError('Unable to load this shared chat. Please try again.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [shareId]);

  return (
    <div className="min-h-dvh bg-background px-6 pb-16 text-text">
      <header className="mx-auto flex max-w-3xl items-center justify-between py-6">
        <p className="font-medium">QuietChat</p>
        <div className="flex items-center gap-3">
          <ThemeToggle />
          <Link
            to="/chats"
            className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-text transition-colors hover:bg-accent-hover"
          >
            Start your own chat
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-3xl">
        {loading ? (
          <p role="status" className="py-16 text-center text-muted">
            Loading shared chat…
          </p>
        ) : notFound ? (
          <div className="py-16 text-center">
            <h1 className="font-display text-3xl font-semibold">This shared chat is unavailable</h1>
            <p className="mt-3 text-muted">The link may have been deleted, or the chat no longer exists.</p>
          </div>
        ) : error ? (
          <p role="alert" className="py-16 text-center text-danger">
            {error}
          </p>
        ) : sharedChat ? (
          <>
            <h1 className="font-display text-[32px] leading-tight">{sharedChat.title}</h1>
            <p className="mt-2 text-sm text-muted">
              Shared chat, read-only. Shared on {formatTime(sharedChat.sharedAt)}.
            </p>
            <div className="mt-8 space-y-6">
              {sharedChat.messages.map((message, index) => (
                <article
                  key={`${message.createdAt}-${index}`}
                  className={message.role === 'user' ? 'flex flex-col items-end' : ''}
                >
                  <p className="mb-1 text-xs font-medium text-muted">
                    {message.role === 'user' ? 'User' : 'Assistant'} ·{' '}
                    <time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time>
                  </p>
                  {message.role === 'user' ? (
                    <div className="max-w-[85%] whitespace-pre-wrap rounded-panel bg-field px-4 py-3">
                      {message.content}
                    </div>
                  ) : (
                    <MarkdownContent content={message.content} />
                  )}
                </article>
              ))}
              {sharedChat.messages.length === 0 && (
                <p className="text-muted">This shared chat has no messages.</p>
              )}
            </div>
            <p className="mt-12 text-center">
              <Link to="/chats" className="font-medium text-accent hover:underline">
                Start your own chat
              </Link>
            </p>
          </>
        ) : null}
      </main>
    </div>
  );
}
