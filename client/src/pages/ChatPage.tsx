import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import { FindBar } from '../components/FindBar.tsx';
import { findMatches, nextMatchIndex } from '../utils/findMatches.ts';
import {
  getChat,
  listChats,
  listMessages,
  renameChat,
  streamMessage,
  streamRegenerate,
  updateChatTools,
  type Chat,
  type Message,
} from '../api/chats.ts';
import { readSseStream, type StreamEvent } from '../api/sse.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { AppHeader } from '../components/AppHeader.tsx';
import { ChatSidebar } from '../components/ChatSidebar.tsx';
import { ChatToolsMenu } from '../components/ChatToolsMenu.tsx';
import { MessageInput } from '../components/MessageInput.tsx';
import { MessageList } from '../components/MessageList.tsx';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition.ts';
import useBackgroundDoneTitle from '../hooks/useBackgroundDoneTitle.ts';

type ActiveTool = { name: string; status: 'started' | 'finished' };

const SCROLL_UP_TOLERANCE = 4;
const RESUME_AUTOSCROLL_THRESHOLD = 24;
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'quietchat:sidebar-collapsed';
const DESKTOP_MEDIA_QUERY = '(min-width: 768px)';
const FIND_MATCH_HIGHLIGHT = 'chat-find-match';
const FIND_MATCH_ACTIVE_HIGHLIGHT = 'chat-find-match-active';

function readSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveSidebarCollapsed(value: boolean) {
  if (!window.matchMedia(DESKTOP_MEDIA_QUERY).matches) return;

  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(value));
  } catch {
    // Storage may be unavailable, but collapsing the sidebar should still work.
  }
}

export function isNearBottom(
  element: Pick<HTMLElement, 'scrollHeight' | 'scrollTop' | 'clientHeight'>,
  threshold = RESUME_AUTOSCROLL_THRESHOLD,
): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= threshold;
}

type HighlightRegistry = {
  clear: () => void;
  set: (name: string, highlight: unknown) => void;
  delete: (name: string) => void;
};

type HighlightCtor = new (...ranges: Range[]) => unknown;

function getHighlightApi(): { registry: HighlightRegistry; Highlight: HighlightCtor } | null {
  const win = window as unknown as {
    CSS?: { highlights?: HighlightRegistry };
    Highlight?: HighlightCtor;
  };
  if (!win.CSS?.highlights || !win.Highlight) return null;
  return { registry: win.CSS.highlights, Highlight: win.Highlight };
}

function clearFindHighlights() {
  const api = getHighlightApi();
  if (!api) return;
  api.registry.delete(FIND_MATCH_HIGHLIGHT);
  api.registry.delete(FIND_MATCH_ACTIVE_HIGHLIGHT);
}

function collectTextRangesInElement(element: HTMLElement, query: string): Range[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (!parent) return NodeFilter.FILTER_REJECT;
      if (parent.closest('[role="search"], button, [aria-hidden="true"]')) {
        return NodeFilter.FILTER_REJECT;
      }
      return node.textContent ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });

  const entries: { node: Text; start: number; end: number }[] = [];
  let fullText = '';
  let current = walker.nextNode();
  while (current) {
    const textNode = current as Text;
    const text = textNode.textContent ?? '';
    const start = fullText.length;
    fullText += text;
    entries.push({ node: textNode, start, end: fullText.length });
    current = walker.nextNode();
  }

  const matches = findMatches(fullText, trimmed);
  const ranges: Range[] = [];

  for (const match of matches) {
    const startEntry = entries.find((e) => e.end > match.start && e.start <= match.start);
    const endEntry = entries.find((e) => e.end >= match.end && e.start < match.end);
    if (!startEntry || !endEntry) continue;

    const range = document.createRange();
    range.setStart(startEntry.node, Math.max(0, match.start - startEntry.start));
    range.setEnd(endEntry.node, Math.min(endEntry.node.length, match.end - endEntry.start));
    ranges.push(range);
  }

  return ranges;
}

function collectMessageRanges(container: HTMLElement, query: string): Range[] {
  const messageElements = Array.from(container.querySelectorAll<HTMLElement>('[data-message-id]'));
  if (messageElements.length === 0) {
    return collectTextRangesInElement(container, query);
  }

  const ranges: Range[] = [];
  for (const messageEl of messageElements) {
    ranges.push(...collectTextRangesInElement(messageEl, query));
  }
  return ranges;
}

function scrollRangeIntoView(container: HTMLElement, range: Range) {
  const rect = range.getBoundingClientRect();
  const hasRect = rect.width > 0 || rect.height > 0;

  if (hasRect) {
    const containerRect = container.getBoundingClientRect();
    const targetTop =
      rect.top - containerRect.top + container.scrollTop - container.clientHeight / 2;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });
    return;
  }

  const anchorElement =
    range.startContainer.nodeType === Node.ELEMENT_NODE
      ? (range.startContainer as Element)
      : range.startContainer.parentElement;
  anchorElement?.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

export function ChatPage() {
  const { chatId } = useParams();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [chats, setChats] = useState<Chat[]>([]);
  const [chatsStatus, setChatsStatus] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [settledChatId, setSettledChatId] = useState<string>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const [activeTools, setActiveTools] = useState<ActiveTool[]>([]);
  const [newChatDisabledTools, setNewChatDisabledTools] = useState<string[]>([]);
  const [savingTools, setSavingTools] = useState(false);
  const voice = useSpeechRecognition({ value: prompt, onChange: setPrompt, onError: setError });
  const abortVoice = voice.abort;
  const bottom = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const startedChatId = useRef<string | null>(null);
  const currentChatId = useRef(chatId);
  const regenerationId = useRef(0);
  const regenerationInProgress = useRef(false);
  const isNearBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const lastScrolledFindKeyRef = useRef<string | null>(null);
  const title = chats.find((chat) => chat.id === chatId)?.title || 'New chat';
  const messagesLoading = chatId !== undefined && settledChatId !== chatId;
  const activeTitle = chats.find((chat) => chat.id === chatId)?.title;
  const disabledTools = chatId
    ? (chats.find((chat) => chat.id === chatId)?.disabledTools ?? [])
    : newChatDisabledTools;
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [matchCount, setMatchCount] = useState(0);
  const findButtonRef = useRef<HTMLDivElement | null>(null);

  function closeFind(restoreFocus = false) {
    setFindOpen(false);
    setFindQuery('');
    setActiveMatchIndex(0);
    setMatchCount(0);
    lastScrolledFindKeyRef.current = null;
    clearFindHighlights();

    if (restoreFocus) {
      requestAnimationFrame(() => {
        findButtonRef.current?.querySelector('button')?.focus();
      });
    }
  }

  function resetAutoScroll() {
    isNearBottomRef.current = true;
    lastScrollTopRef.current = scrollContainerRef.current?.scrollTop ?? 0;
  }

  function handleNextMatch() {
    if (matchCount === 0) return;
    setActiveMatchIndex((current) => nextMatchIndex(current, matchCount, 'next'));
  }

  function handlePrevMatch() {
    if (matchCount === 0) return;
    setActiveMatchIndex((current) => nextMatchIndex(current, matchCount, 'prev'));
  }

  useEffect(() => {
    closeFind(false);
  }, [chatId]);

  useEffect(() => {
    return () => {
      clearFindHighlights();
    };
  }, []);

  useEffect(() => {
    const container = scrollContainerRef.current;
    const api = getHighlightApi();
    const trimmedQuery = findQuery.trim();

    if (!findOpen || !container || !trimmedQuery) {
      setMatchCount(0);
      setActiveMatchIndex(0);
      lastScrolledFindKeyRef.current = null;
      clearFindHighlights();
      return;
    }

    const ranges = collectMessageRanges(container, trimmedQuery);
    setMatchCount(ranges.length);

    if (ranges.length === 0) {
      setActiveMatchIndex(0);
      clearFindHighlights();
      return;
    }

    const safeIndex = activeMatchIndex >= ranges.length ? 0 : activeMatchIndex;
    if (safeIndex !== activeMatchIndex) {
      setActiveMatchIndex(safeIndex);
    }

    const activeRange = ranges[safeIndex];
    if (api) {
      api.registry.set(FIND_MATCH_HIGHLIGHT, new api.Highlight(...ranges));
      if (activeRange) {
        api.registry.set(FIND_MATCH_ACTIVE_HIGHLIGHT, new api.Highlight(activeRange));
      }
    }

    const scrollKey = `${chatId ?? ''}|${trimmedQuery}|${safeIndex}`;
    if (activeRange && lastScrolledFindKeyRef.current !== scrollKey) {
      lastScrolledFindKeyRef.current = scrollKey;
      scrollRangeIntoView(container, activeRange);
    }
  }, [activeMatchIndex, chatId, findOpen, findQuery, messages, messagesLoading]);

  useEffect(() => {
    currentChatId.current = chatId;
    if (chatId) setNewChatDisabledTools([]);
  }, [chatId]);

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
  }, []);

  useEffect(() => {
    let ignore = false;
    regenerationId.current += 1;

    if (regenerationInProgress.current) {
      regenerationInProgress.current = false;
      setBusy(false);
    }

    setActiveTools([]);
    abortVoice();
    setError('');

    if (!chatId) {
      resetAutoScroll();
      setSettledChatId(undefined);
      setMessages([]);
    } else if (startedChatId.current === chatId) {
      startedChatId.current = null;
    } else {
      resetAutoScroll();
      setSettledChatId(undefined);
      setMessages([]);
      listMessages(chatId)
        .then((loadedMessages) => {
          if (!ignore) {
            resetAutoScroll();
            setSettledChatId(chatId);
            setMessages((current) => {
              const streamedAssistantById = new Map(
                current
                  .filter((message) => message.role === 'assistant' && message.id !== 'assistant-pending')
                  .map((message) => [message.id, message]),
              );
              const loadedIds = new Set(loadedMessages.map((message) => message.id));
              const latestLoadedMessages = loadedMessages.map(
                (message) => streamedAssistantById.get(message.id) ?? message,
              );
              const streamedAssistantMessages = [...streamedAssistantById.values()].filter(
                (message) => !loadedIds.has(message.id),
              );
              const pendingMessages = current.filter((message) => message.id === 'assistant-pending');
              return [...latestLoadedMessages, ...streamedAssistantMessages, ...pendingMessages];
            });
          }
        })
        .catch((reason: unknown) => {
          if (ignore) return;
          setSettledChatId(chatId);
          setError(reason instanceof ApiError ? reason.message : 'Unable to load messages.');
        });
    }

    return () => {
      ignore = true;
    };
  }, [abortVoice, chatId]);

  useEffect(() => {
    if (isNearBottomRef.current) {
      bottom.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [messages]);

  useEffect(() => {
    document.title = activeTitle ? `${activeTitle} · QuietChat` : 'QuietChat';
    return () => {
      document.title = 'QuietChat';
    };
  }, [activeTitle]);

  const markResponseDone = useBackgroundDoneTitle(activeTitle);

  function newChat() {
    abortVoice();
    setError('');
    setSidebarOpen(false);
    setNewChatDisabledTools([]);
    navigate('/chats');
  }

  function storeChatTools(chat: Chat) {
    setChats((current) => {
      const existing = current.find((item) => item.id === chat.id);
      return existing
        ? current.map((item) => (item.id === chat.id ? { ...item, disabledTools: chat.disabledTools } : item))
        : [chat, ...current];
    });
  }

  async function loadChatTools() {
    if (chatId) storeChatTools(await getChat(chatId));
  }

  async function changeChatTools(next: string[]) {
    if (!chatId) {
      setNewChatDisabledTools(next);
      return;
    }
    setSavingTools(true);
    try {
      storeChatTools(await updateChatTools(chatId, next));
    } finally {
      setSavingTools(false);
    }
  }

  async function handleRenameChat(id: string, newTitle: string) {
    const updatedChat = await renameChat(id, newTitle);
    setChats((current) => current.map((chat) => (chat.id === id ? updatedChat : chat)));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = prompt.trim();
    if (!content || busy || savingTools) return;
    const submittedChatId = chatId;
    const submittedDisabledTools = disabledTools;
    let responseChatId = chatId;
    abortVoice();
    setPrompt('');
    setError('');
    setActiveTools([]);
    setBusy(true);
    resetAutoScroll();
    setMessages((current) => [
      ...current,
      { id: crypto.randomUUID(), role: 'user', content },
      { id: 'assistant-pending', role: 'assistant', content: '' },
    ]);
    try {
      const response = await streamMessage(content, chatId, chatId ? undefined : submittedDisabledTools);
      if (!response.body) throw new Error('The server did not start a response stream.');
      for await (const streamEvent of readSseStream(response.body)) {
        applyEvent(streamEvent, submittedChatId, responseChatId, submittedDisabledTools);
        if (streamEvent.type === 'conversation') responseChatId = streamEvent.conversationId;
      }
    } catch (reason) {
      const responseIsVisible =
        currentChatId.current === (responseChatId ?? submittedChatId) ||
        (responseChatId !== undefined && startedChatId.current === responseChatId);

      if (responseIsVisible) {
        setError(
          reason instanceof ApiError ? reason.message : 'The assistant could not reply. Please try again.',
        );
        setMessages((current) => current.filter((message) => message.id !== 'assistant-pending'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function regenerate(messageId: string) {
    if (!chatId || busy) return;

    const messageIndex = messages.findIndex((message) => message.id === messageId);
    const targetMessage = messages[messageIndex];

    if (
      !targetMessage ||
      targetMessage.role !== 'assistant' ||
      messageIndex !== messages.length - 1 ||
      messages[messageIndex - 1]?.role !== 'user'
    ) {
      return;
    }

    const temporaryId = 'assistant-regenerating';
    const requestId = ++regenerationId.current;
    regenerationInProgress.current = true;

    setError('');
    setActiveTools([]);
    setBusy(true);
    setMessages((current) => [...current, { id: temporaryId, role: 'assistant', content: '' }]);

    let completed = false;

    try {
      const response = await streamRegenerate(chatId);

      if (requestId !== regenerationId.current) return;

      if (!response.body) {
        throw new Error('The server did not start a response stream.');
      }

      for await (const event of readSseStream(response.body)) {
        if (requestId !== regenerationId.current) break;
        if (event.type === 'token') {
          setMessages((current) =>
            current.map((message) =>
              message.id === temporaryId ? { ...message, content: message.content + event.text } : message,
            ),
          );
        } else if (event.type === 'tool') {
          setActiveTools((current) => {
            const existing = current.filter((tool) => tool.name !== event.name);
            return [...existing, { name: event.name, status: event.status }];
          });
        } else if (event.type === 'done') {
          completed = true;

          setMessages((current) =>
            current
              .filter((message) => message.id !== temporaryId)
              .map((message) =>
                message.id === messageId
                  ? {
                      ...message,
                      id: event.messageId,
                      content: event.text,
                      toolsUsed: event.toolsUsed,
                      usage: event.usage,
                    }
                  : message,
              ),
          );

          setActiveTools([]);
          break;
        } else if (event.type === 'error') {
          completed = true;
          setError(event.message);
          setMessages((current) => current.filter((message) => message.id !== temporaryId));
          setActiveTools([]);
          break;
        }
      }

      if (!completed) {
        throw new Error('The response stream ended before regeneration completed.');
      }
    } catch (reason) {
      if (requestId === regenerationId.current) {
        setError(
          reason instanceof ApiError
            ? reason.message
            : 'The assistant could not regenerate its answer. Please try again.',
        );

        setMessages((current) => current.filter((message) => message.id !== temporaryId));

        setActiveTools([]);
      }
    } finally {
      if (requestId === regenerationId.current) {
        regenerationInProgress.current = false;
        setBusy(false);
      }
    }
  }

  function openSidebar() {
    setSidebarOpen(true);
    setSidebarCollapsed(false);
    saveSidebarCollapsed(false);
  }

  function collapseSidebar() {
    setSidebarOpen(false);
    setSidebarCollapsed(true);
    saveSidebarCollapsed(true);
  }

  function applySuggestion(text: string) {
    setPrompt(text);
    input.current?.focus();
  }

  function refreshChat(chatId: string) {
    getChat(chatId)
      .then((updatedChat) =>
        setChats((current) => current.map((chat) => (chat.id === chatId ? updatedChat : chat))),
      )
      .catch(() => {});
  }

  function applyEvent(
    event: StreamEvent,
    submittedChatId?: string,
    responseChatId?: string,
    initialTools: string[] = [],
  ) {
    const responseIsVisible =
      currentChatId.current === (responseChatId ?? submittedChatId) ||
      (responseChatId !== undefined && startedChatId.current === responseChatId);

    if (event.type === 'conversation') {
      if (event.conversationId === submittedChatId) {
        const sentChatId = event.conversationId;
        setChats((current) => {
          const sentChat = current.find((chat) => chat.id === sentChatId);
          return sentChat
            ? [
                { ...sentChat, updatedAt: new Date().toISOString() },
                ...current.filter((chat) => chat.id !== sentChatId),
              ]
            : current;
        });
        refreshChat(sentChatId);
        return;
      }
      setChats((current) => [
        {
          id: event.conversationId,
          title: event.title,
          updatedAt: new Date().toISOString(),
          disabledTools: initialTools,
        },
        ...current,
      ]);
      refreshChat(event.conversationId);
      if (!responseIsVisible) return;

      startedChatId.current = event.conversationId;
      setSettledChatId(event.conversationId);
      navigate(`/chats/${event.conversationId}`, { replace: true });
    } else if (event.type === 'token') {
      if (!responseIsVisible) return;

      setMessages((current) =>
        current.map((message) =>
          message.id === 'assistant-pending'
            ? { ...message, content: message.content + event.text }
            : message,
        ),
      );
    } else if (event.type === 'tool') {
      if (!responseIsVisible) return;

      setActiveTools((current) => {
        const existing = current.filter((tool) => tool.name !== event.name);
        return [...existing, { name: event.name, status: event.status }];
      });
    } else if (event.type === 'done') {
      markResponseDone();
      if (!responseIsVisible) return;

      setMessages((current) => {
        const reply: Message = {
          id: event.messageId,
          role: 'assistant',
          content: event.text,
          toolsUsed: event.toolsUsed,
          ...(event.usage ? { usage: event.usage } : {}),
        };

        if (current.some((message) => message.id === event.messageId)) {
          return current
            .filter((message) => message.id !== 'assistant-pending')
            .map((message) => (message.id === event.messageId ? reply : message));
        }

        if (current.some((message) => message.id === 'assistant-pending')) {
          return current.map((message) => (message.id === 'assistant-pending' ? reply : message));
        }

        return [...current, reply];
      });
    } else if (event.type === 'title') {
      setChats((current) =>
        current.map((chat) => (chat.id === event.conversationId ? { ...chat, title: event.title } : chat)),
      );
    } else if (event.type === 'error') {
      if (!responseIsVisible) return;

      setError(event.message);
      setMessages((current) => current.filter((message) => message.id !== 'assistant-pending'));
      setActiveTools([]);
    }
  }

  return (
    <div className="flex h-dvh min-h-120 bg-background">
      <ChatSidebar
        chats={chats}
        status={chatsStatus}
        chatId={chatId}
        userName={user?.name}
        open={sidebarOpen}
        collapsed={sidebarCollapsed}
        onNewChat={newChat}
        onRenameChat={handleRenameChat}
        onSignOut={() => void logout()}
        onClose={() => setSidebarOpen(false)}
        onCollapse={collapseSidebar}
      />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <AppHeader
          title={title}
          sidebarCollapsed={sidebarCollapsed}
          onMenuClick={openSidebar}
          messages={messages}
          busy={busy}
          onFindClick={() => setFindOpen((prev) => !prev)}
          findButtonRef={findButtonRef}
        />
        {findOpen && (
          <div className="px-5 pb-2 sm:px-10">
            <div className="mx-auto flex max-w-3xl justify-end">
              <FindBar
                query={findQuery}
                matchCount={matchCount}
                activeIndex={activeMatchIndex}
                onQueryChange={(value) => {
                  setFindQuery(value);
                  setActiveMatchIndex(0);
                }}
                onNext={handleNextMatch}
                onPrev={handlePrevMatch}
                onClose={() => closeFind(true)}
              />
            </div>
          </div>
        )}

        <section
          ref={scrollContainerRef}
          className="min-h-0 flex-1 overflow-y-auto px-5 pb-10 pt-4 sm:px-10"
          onScroll={(event) => {
            const container = event.currentTarget;
            const { scrollHeight, scrollTop, clientHeight } = container;
            const distance = scrollHeight - scrollTop - clientHeight;

            if (scrollTop < lastScrollTopRef.current && distance > SCROLL_UP_TOLERANCE) {
              isNearBottomRef.current = false;
            } else if (isNearBottom(container, RESUME_AUTOSCROLL_THRESHOLD)) {
              isNearBottomRef.current = true;
            }

            lastScrollTopRef.current = scrollTop;
          }}
        >
          {messagesLoading && chatsStatus !== 'loading' && (
            <p role="status" className="sr-only">
              Loading…
            </p>
          )}
          <MessageList
            messages={messages}
            loading={messagesLoading}
            busy={busy}
            activeTools={activeTools}
            onSuggestion={applySuggestion}
            onRegenerate={regenerate}
          />
          <div ref={bottom} />
        </section>
        <div className="w-full px-4 pb-4 sm:px-10 sm:pb-6">
          {error && (
            <p role="alert" className="mx-auto mb-3 max-w-3xl px-2 text-sm text-danger">
              {error}
            </p>
          )}
          <div className="mx-auto mb-2 max-w-3xl">
            <ChatToolsMenu
              key={chatId ?? 'new'}
              disabledTools={disabledTools}
              busy={busy}
              onLoad={loadChatTools}
              onChange={changeChatTools}
            />
          </div>
          <MessageInput
            value={prompt}
            busy={busy || savingTools}
            inputRef={input}
            voice={voice}
            onChange={setPrompt}
            onSubmit={submit}
          />
          <p className="mt-3 text-center text-xs text-muted">
            AI can make mistakes. Check important information.
          </p>
        </div>
      </main>
    </div>
  );
}
