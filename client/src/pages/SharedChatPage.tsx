
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import { ApiError } from '../api/client.ts';
import { getSharedChat, type SharedConversation } from '../api/sharedChat.ts';

export function SharedChatPage() {
  const { shareId } = useParams();
  const [conversation, setConversation] = useState<SharedConversation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    document.title = 'Shared conversation | Open Agent';

    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex, nofollow';
    document.head.appendChild(robots);

    return () => {
      robots.remove();
      document.title = 'Open Agent';
    };
  }, []);

  useEffect(() => {
    let ignore = false;

    if (!shareId) {
      setError('This shared conversation could not be found.');
      setLoading(false);
      return;
    }

    getSharedChat(shareId)
      .then((result) => {
        if (!ignore) setConversation(result);
      })
      .catch((reason: unknown) => {
        if (ignore) return;

        setError(
          reason instanceof ApiError && reason.status === 404
            ? 'This shared conversation is no longer available.'
            : 'Unable to load this shared conversation. Please try again.',
        );
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });

    return () => {
      ignore = true;
    };
  }, [shareId]);

  return (
    <main className="min-h-dvh bg-background px-5 py-8 sm:px-8">
      <div className="mx-auto max-w-3xl">
        <header className="mb-10 flex items-center justify-between gap-4 border-b border-border pb-5">
          <Link to="/chats" className="text-lg font-semibold">
            Open Agent
          </Link>
          <Link
            to="/chats"
            className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-text transition-opacity hover:opacity-80"
          >
            Start your own chat
          </Link>
        </header>

        {loading && (
          <p role="status" className="py-16 text-center text-muted">
            Loading shared conversation...
          </p>
        )}

        {error && (
          <section className="py-16 text-center">
            <h1 className="text-2xl font-semibold">Conversation unavailable</h1>
            <p role="alert" className="mt-3 text-muted">{error}</p>
            <Link to="/chats" className="mt-6 inline-block text-sm underline">
              Start your own chat
            </Link>
          </section>
        )}

        {conversation && (
          <>
            <div className="mb-10">
              <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted">
                Shared conversation
              </p>
              <h1 className="text-3xl font-semibold leading-tight">
                {conversation.title}
              </h1>
              <p className="mt-3 text-sm text-muted">
                Read-only conversation · Anyone with this link can view it
              </p>
            </div>

            <div className="space-y-10">
              {conversation.messages.map((message, index) => (
                <article
                  key={`${message.createdAt}-${index}`}
                  className={
                    message.role === 'user'
                      ? 'ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-card bg-accent px-5 py-3.5 leading-7 text-accent-text'
                      : 'markdown-content leading-8'
                  }
                >
                  {message.role === 'user' ? (
                    message.content
                  ) : (
                    <ReactMarkdown
                      rehypePlugins={[rehypeHighlight]}
                      components={{ img: () => null }}
                    >
                      {message.content}
                    </ReactMarkdown>
                  )}
                </article>
              ))}
            </div>
          </>
        )}

        <footer className="mt-16 border-t border-border py-6 text-center text-sm text-muted">
          This is a read-only snapshot of a conversation.
        </footer>
      </div>
    </main>
  );
}
