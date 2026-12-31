import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Chat } from '../api/chats.ts';
import { rankChats } from '../utils/rankChats.ts';
import { Icon } from './Icon.tsx';

type Props = {
  chats: Chat[];
  onClose: () => void;
  onNewChat: () => void;
  onCloseSidebar: () => void;
};

export function QuickSwitcher({ chats, onNewChat, onCloseSidebar, onClose }: Props) {
  const navigate = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const activeOption = useRef<HTMLLIElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const matches = rankChats(chats, query);
  const options = query.trim() ? matches : [...matches, null];
  const selected = Math.min(index, options.length - 1);

  useLayoutEffect(() => {
    const previous = document.activeElement;
    const modal = dialog.current!;
    modal.showModal();
    input.current?.focus();
    return () => {
      modal.close();
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);

  useEffect(() => {
    activeOption.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected, query]);

  function choose(chat: Chat | null) {
    onClose();
    if (!chat) return onNewChat();
    onCloseSidebar();
    navigate(`/chats/${chat.id}`);
  }

  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || !options.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setIndex((selected + step + options.length) % options.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(options[selected]);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-label="Quick switcher"
      onCancel={onClose}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      }}
      className="m-auto flex max-h-[85dvh] w-[min(34rem,92vw)] flex-col rounded-panel bg-surface p-4 text-text backdrop:bg-overlay"
    >
      <div className="mb-3 flex items-center justify-between px-2">
        <h2 className="font-display text-2xl">Jump to chat</h2>
        <button type="button" onClick={onClose} className="rounded-full px-3 py-2 text-sm hover:bg-hover">
          Close
        </button>
      </div>
      <label className="relative">
        <Icon name="search" className="absolute left-4 top-3 size-5 text-muted" />
        <input
          ref={input}
          role="combobox"
          aria-label="Search chat titles"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={listId}
          aria-activedescendant={selected >= 0 ? `${listId}-${selected}` : undefined}
          placeholder="Search chat titles"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          onKeyDown={handleKey}
          className="h-11 w-full rounded-full bg-field pl-12 pr-4 placeholder:text-muted"
        />
      </label>
      <p role="status" className="px-3 pb-2 pt-4 text-sm text-muted">
        {!query.trim() ? 'Recent chats' : matches.length ? `Matches (${matches.length})` : 'No matching chats'}
      </p>
      <ul id={listId} role="listbox" aria-label="Chats" className="overflow-y-auto">
        {options.map((chat, position) => (
          <li
            key={chat?.id ?? 'new'}
            ref={position === selected ? activeOption : undefined}
            id={`${listId}-${position}`}
            role="option"
            aria-selected={position === selected}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(chat)}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-card px-3 text-sm hover:bg-hover aria-selected:bg-accent-soft aria-selected:font-medium aria-selected:text-accent"
          >
            {!chat && <Icon name="plus" className="size-4" />}
            <span className="truncate">{chat?.title || 'New chat'}</span>
            {position === selected && <span aria-hidden="true" className="ml-auto">↵</span>}
          </li>
        ))}
      </ul>
      <p className="px-3 pt-3 text-xs text-muted">↑ ↓ Navigate · Enter Open · Esc Close</p>
    </dialog>
  );
}
