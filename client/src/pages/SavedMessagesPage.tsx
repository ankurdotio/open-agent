import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import {
  listChats,
  listSavedMessages,
  pinChat,
  renameChat,
  updateMessageSavedStatus,
  type Chat,
  type SavedMessage,
  type SavedMessagesResponse,
} from '../api/chats.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { AppHeader } from '../components/AppHeader.tsx';
import { ChatSidebar } from '../components/ChatSidebar.tsx';
import { Icon } from '../components/Icon.tsx';
import { IconButton } from '../components/IconButton.tsx';
import { useTextSize } from '../hooks/useTextSize.ts';

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'quietchat:sidebar-collapsed';

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function conversationId(message: SavedMessage): string | undefined {
  if (typeof message.chatId === 'string') return message.chatId;
  return message.chatId._id ?? message.chatId.id;
}

function formatSavedDate(savedAt: string): string {
  const date = new Date(savedAt);
  if (Number.isNaN(date.getTime())) return 'Saved date unavailable';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function SavedMessagesPage() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [chats, setChats] = useState<Chat[]>([]);
  const [chatsStatus, setChatsStatus] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [messages, setMessages] = useState<SavedMessage[]>([]);
  const [nextPage, setNextPage] = useState<SavedMessagesResponse['nextPage']>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const { textSize, setTextSize } = useTextSize();

  useEffect(() => {
    listChats()
      .then((loadedChats) => {
        setChats(loadedChats);
        setChatsStatus('loaded');
      })
      .catch((reason: unknown) => {
        setChatsStatus('failed');
        setError(reason instanceof ApiError ? reason.message : 'Unable to load chats.');
      });

    listSavedMessages()
      .then((result) => {
        setMessages(result.messages);
        setNextPage(result.nextPage);
      })
      .catch((reason: unknown) => {
        setError(reason instanceof ApiError ? reason.message : 'Unable to load saved messages.');
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(''), 2500);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  async function loadMore() {
    if (!nextPage || loadingMore) return;
    setLoadingMore(true);
    try {
      const result = await listSavedMessages(nextPage);
      setMessages((current) => [...current, ...result.messages]);
      setNextPage(result.nextPage);
    } catch (reason: unknown) {
      setError(reason instanceof ApiError ? reason.message : 'Unable to load more saved messages.');
    } finally {
      setLoadingMore(false);
    }
  }

  async function unsave(message: SavedMessage) {
    const chatId = conversationId(message);
    if (!chatId) return;
    try {
      await updateMessageSavedStatus(chatId, message.id, false);
      setMessages((current) => current.filter((item) => item.id !== message.id));
      setToast('Message removed from saved');
    } catch (reason: unknown) {
      setError(reason instanceof ApiError ? reason.message : 'Unable to remove saved message.');
    }
  }

  function collapseSidebar() {
    setSidebarCollapsed((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next));
      } catch {
        // Sidebar state is still applied for this session.
      }
      return next;
    });
  }

  return (
    <div className="flex h-dvh min-h-120 bg-background">
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 top-5 z-50 -translate-x-1/2 rounded-full bg-accent px-5 py-3 text-sm font-medium text-accent-text shadow-lg"
        >
          {toast}
        </div>
      )}
      <ChatSidebar
        chats={chats}
        status={chatsStatus}
        userName={user?.name}
        open={sidebarOpen}
        collapsed={sidebarCollapsed}
        onNewChat={() => navigate('/chats')}
        onOpenSwitcher={() => navigate('/chats')}
        onRenameChat={async (chatId, title) => {
          const updatedChat = await renameChat(chatId, title);
          setChats((current) => current.map((chat) => (chat.id === chatId ? updatedChat : chat)));
        }}
        onPinChat={async (chatId, pinned) => {
          const updatedChat = await pinChat(chatId, pinned);
          setChats((current) =>
            current.map((chat) => (chat.id === chatId ? { ...chat, pinnedAt: updatedChat.pinnedAt } : chat)),
          );
        }}
        onSignOut={() => void logout()}
        onClose={() => setSidebarOpen(false)}
        onCollapse={collapseSidebar}
      />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <AppHeader
          title="Saved messages"
          sidebarCollapsed={sidebarCollapsed}
          onMenuClick={() => setSidebarOpen(true)}
          onSearchClick={() => navigate('/chats')}
          textSize={textSize}
          onTextSizeChange={setTextSize}
        />
        <section className="min-h-0 flex-1 overflow-y-auto px-5 pb-10 pt-4 sm:px-10">
          <div className="mx-auto max-w-3xl">
            <h1 className="font-display text-3xl">Saved messages</h1>
            {loading ? (
              <p role="status" className="mt-8 text-sm text-muted">
                Loading saved messages…
              </p>
            ) : messages.length === 0 ? (
              <div className="mt-16 text-center">
                <div className="mx-auto grid size-12 place-items-center rounded-full bg-accent-soft text-accent">
                  <Icon name="bookmark" className="size-5" />
                </div>
                <p className="mt-4 font-medium">No saved messages yet</p>
                <p className="mt-1 text-sm text-muted">
                  Use the bookmark button on a message to save it here.
                </p>
              </div>
            ) : (
              <div className="mt-8 space-y-4">
                {messages.map((message) => {
                  const chatId = conversationId(message);
                  const title = typeof message.chatId === 'string' ? 'Conversation' : message.chatId.title;
                  return (
                    <article key={message.id} className="rounded-card bg-surface p-5">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          {chatId ? (
                            <Link
                              to={`/chats/${chatId}?message=${encodeURIComponent(message.id)}`}
                              className="block rounded-card focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                            >
                              <span className="text-xs font-medium text-accent">{title}</span>
                              <p className="mt-2 whitespace-pre-wrap leading-7">{message.content}</p>
                              <p className="mt-3 text-xs text-muted">
                                Saved {formatSavedDate(message.savedAt)}
                              </p>
                            </Link>
                          ) : (
                            <>
                              <span className="text-xs font-medium text-muted">{title}</span>
                              <p className="mt-2 whitespace-pre-wrap leading-7">{message.content}</p>
                              <p className="mt-3 text-xs text-muted">
                                Saved {formatSavedDate(message.savedAt)}
                              </p>
                            </>
                          )}
                        </div>
                        <IconButton
                          label="Remove saved message"
                          onClick={() => void unsave(message)}
                          className="size-9"
                        >
                          <Icon name="bookmark" className="size-[18px]" filled />
                        </IconButton>
                      </div>
                    </article>
                  );
                })}
                {nextPage && (
                  <button
                    type="button"
                    onClick={() => void loadMore()}
                    disabled={loadingMore}
                    className="mx-auto block rounded-full bg-field px-4 py-2 text-sm hover:bg-hover disabled:opacity-60"
                  >
                    {loadingMore ? 'Loading…' : 'Load more'}
                  </button>
                )}
              </div>
            )}
            {error && (
              <p role="alert" className="mt-4 text-sm text-danger">
                {error}
              </p>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
