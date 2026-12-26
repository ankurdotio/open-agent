import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { Chat } from '../api/chats.ts';
import { groupChatsByDate } from '../utils/groupChatsByDate.ts';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { Skeleton } from './Skeleton.tsx';

type Props = {
  chats: Chat[];
  status?: 'loading' | 'loaded' | 'failed';
  chatId?: string;
  userName?: string;
  open: boolean;
  collapsed: boolean;
  onNewChat: () => void;
  onRenameChat: (chatId: string, title: string) => Promise<void>;
  onDeleteChat: (chatId: string) => Promise<void>;
  onSignOut: () => void;
  onClose: () => void;
  onCollapse: () => void;
};

function initials(name = '') {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0].toUpperCase())
      .join('') || '?'
  );
}

export function ChatSidebar({
  chats,
  status = 'loaded',
  chatId,
  userName,
  open,
  collapsed,
  onNewChat,
  onRenameChat,
  onDeleteChat,
  onSignOut,
  onClose,
  onCollapse,
}: Props) {
  const [query, setQuery] = useState('');
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [renameError, setRenameError] = useState('');
  const [deletingChatId, setDeletingChatId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const search = query.trim().toLowerCase();
  const visibleChats = search
    ? chats.filter((chat) => (chat.title || 'New chat').toLowerCase().includes(search))
    : chats;
  const chatGroups = groupChatsByDate(visibleChats, new Date());
  const [openMenuChatId, setOpenMenuChatId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

useEffect(() => {
  function handleOutsideClick(event: MouseEvent) {
    if (
      menuRef.current &&
      !menuRef.current.contains(event.target as Node)
    ) {
      setOpenMenuChatId(null);
    }
  }

  document.addEventListener('mousedown', handleOutsideClick);

  return () => {
    document.removeEventListener('mousedown', handleOutsideClick);
  };
}, []);

  function startRename(chat: Chat) {
    setEditingChatId(chat.id);
    setTitleDraft(chat.title || 'New chat');
    setRenameError('');
  }

  async function saveRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editingChatId || savingRename) return;
    const title = titleDraft.trim();
    if (!title || title.length > 80) {
      setRenameError('Title must be 1–80 characters.');
      return;
    }

    setSavingRename(true);
    setRenameError('');
    try {
      await onRenameChat(editingChatId, title);
      setEditingChatId(null);
    } catch (reason) {
      setRenameError(reason instanceof Error ? reason.message : 'Unable to rename chat. Please try again.');
    } finally {
      setSavingRename(false);
    }
  }

  async function handleDelete(chat: Chat) {
    const chatTitle = chat.title || 'New chat';

    if (!window.confirm(`Are you sure you want to delete "${chatTitle}"? This action cannot be undone.`)) {
      return;
    }

    setDeletingChatId(chat.id);
    setDeleteError('');

    try {
      await onDeleteChat(chat.id);

      if (editingChatId === chat.id) {
        setEditingChatId(null);
      }
    } catch (reason) {
      setDeleteError(reason instanceof Error ? reason.message : 'Unable to delete chat. Please try again.');
    } finally {
      setDeletingChatId(null);
    }
  }

  return (
    <>
      {open && (
        <button
          aria-label="Close menu"
          onClick={onClose}
          className="fixed inset-0 z-10 bg-overlay md:hidden"
        />
      )}
      <aside
        className={`${open ? 'translate-x-0' : '-translate-x-full max-md:invisible'} ${collapsed ? 'md:hidden' : ''} fixed inset-y-0 left-0 z-20 flex w-72 flex-col bg-sidebar px-4 py-5 transition-[translate,visibility] md:static md:translate-x-0`}
      >
        <div className="mb-6 flex items-center justify-between pl-2">
          <Link to="/chats" onClick={onClose} className="font-display text-2xl tracking-tight">
            QuietChat
          </Link>
          <IconButton label="Close sidebar" onClick={onCollapse}>
            <Icon name="panel" />
          </IconButton>
        </div>
        <button
          onClick={onNewChat}
          className="flex h-12 items-center justify-center gap-2 rounded-full bg-accent font-medium text-accent-text transition-colors hover:bg-accent-hover"
        >
          <Icon name="plus" />
          New chat
        </button>
        <label className="relative mt-4 block">
          <span className="sr-only">Search chats</span>
          <Icon
            name="search"
            className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted"
          />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search chats"
            className="h-11 w-full appearance-none rounded-full border-0 bg-background pl-11 pr-4 text-sm placeholder:text-muted [&::-webkit-search-cancel-button]:appearance-none"
          />
        </label>
        <p className="mb-2 mt-8 px-4 text-xs font-medium text-muted">Recent</p>
        <nav ref={menuRef} aria-label="Chats" className="-mx-1 flex-1 overflow-y-auto px-1 pb-1">
          {chatGroups.map((group) => (
            <section key={group.heading}>
              <h2 className="mb-2 mt-8 px-4 text-xs font-medium text-muted">{group.heading}</h2>
              <div className="space-y-1">
                {group.chats.map((chat) => {
                  const active = chatId === chat.id;
                  const chatTitle = chat.title || 'New chat';
                  if (editingChatId === chat.id) {
                    return (
                      <form key={chat.id} onSubmit={saveRename} className="rounded-card bg-surface p-2">
                        <label className="sr-only" htmlFor={`chat-title-${chat.id}`}>
                          Chat title
                        </label>
                        <input
                          id={`chat-title-${chat.id}`}
                          autoFocus
                          maxLength={80}
                          value={titleDraft}
                          onChange={(event) => {
                            setTitleDraft(event.target.value);
                            setRenameError('');
                          }}
                          aria-invalid={renameError ? true : undefined}
                          aria-describedby={renameError ? `chat-title-error-${chat.id}` : undefined}
                          className="h-10 w-full rounded-card bg-field px-3 text-sm"
                        />
                        {renameError && (
                          <p
                            id={`chat-title-error-${chat.id}`}
                            role="alert"
                            className="mt-1 px-2 text-xs text-danger"
                          >
                            {renameError}
                          </p>
                        )}
                        <div className="mt-2 flex justify-end gap-1">
                          <button
                            type="button"
                            disabled={savingRename}
                            onClick={() => setEditingChatId(null)}
                            className="rounded-full px-3 py-1.5 text-xs text-muted hover:bg-hover"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={savingRename}
                            className="rounded-full bg-accent px-3 py-1.5 text-xs font-medium text-accent-text hover:bg-accent-hover disabled:opacity-60"
                          >
                            {savingRename ? 'Saving…' : 'Save'}
                          </button>
                        </div>
                      </form>
                    );
                  }
                  return (
                    <div
                      key={chat.id}
                      className="group relative flex items-center rounded-full hover:bg-hover"
                    >
                      <Link
                        to={`/chats/${chat.id}`}
                        onClick={onClose}
                        aria-current={active ? 'page' : undefined}
                        className={`min-w-0 flex-1 truncate rounded-full px-4 py-2.5 text-sm transition-colors ${active ? 'bg-surface font-medium text-text' : 'text-muted hover:text-text'}`}
                      >
                        {chatTitle}
                      </Link>
                      <div className="relative shrink-0">
                        <IconButton
                          label={`More options for ${chatTitle}`}
                          onClick={() => setOpenMenuChatId(openMenuChatId === chat.id ? null : chat.id)}
                          disabled={deletingChatId === chat.id}
                          className="size-8 opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
                        >
                          <Icon name="more" className="size-5" />
                        </IconButton>

                        {openMenuChatId === chat.id && (
                          <div className="absolute right-0 top-full z-30 mt-1 w-36 rounded-lg border border-border bg-surface p-1 shadow-lg">
                            <button
                              type="button"
                              aria-label={`Rename ${chatTitle}`}
                              onClick={() => {
                                setOpenMenuChatId(null);
                                startRename(chat);
                              }}
                              className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm hover:bg-hover"
                            >
                              <Icon name="edit" className="size-4" />
                              Rename
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuChatId(null);
                                void handleDelete(chat);
                              }}
                              disabled={deletingChatId === chat.id}
                              className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm text-danger hover:bg-hover"
                            >
                              <Icon name="trash" className="size-4" />
                              Delete
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
          {status === 'loading' && (
            <div className="mt-8 space-y-1">
              <p role="status" className="sr-only">Loading…</p>
              {['w-3/4', 'w-1/2', 'w-2/3', 'w-5/6'].map((width) => (
                <div key={width} className="px-4 py-3">
                  <Skeleton className={`h-4 rounded-full ${width}`} />
                </div>
              ))}
            </div>
          )}
          {status === 'loaded' && visibleChats.length === 0 && (
            <p className="px-4 py-2 text-sm text-muted">{search ? 'No matching chats' : 'No chats yet'}</p>
          )}
        </nav>
        {deleteError && (
          <p role="alert" className="mt-2 px-2 text-xs text-danger">
            {deleteError}
          </p>
        )}
        <div className="mt-4 flex items-center gap-3 pl-1">
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-full bg-accent-soft text-xs font-medium text-accent"
          >
            {initials(userName)}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{userName}</span>
          <IconButton label="Sign out" onClick={onSignOut}>
            <Icon name="log-out" />
          </IconButton>
        </div>
      </aside>
    </>
  );
}
