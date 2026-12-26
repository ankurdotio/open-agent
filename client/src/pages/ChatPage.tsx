
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import { archiveChat, getChat, listChats, listMessages, renameChat, streamMessage, updateChatTools, type Chat, type Message } from '../api/chats.ts';
import { readSseStream, type StreamEvent } from '../api/sse.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { AppHeader } from '../components/AppHeader.tsx';
import { ChatSidebar } from '../components/ChatSidebar.tsx';
import { ChatToolsMenu } from '../components/ChatToolsMenu.tsx';
import { MessageInput } from '../components/MessageInput.tsx';
import { MessageList } from '../components/MessageList.tsx';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition.ts';

type ActiveTool = { name: string; status: 'started' | 'finished' };

const SCROLL_UP_TOLERANCE = 4;
const RESUME_AUTOSCROLL_THRESHOLD = 24;

export function isNearBottom(
  element: Pick<HTMLElement, 'scrollHeight' | 'scrollTop' | 'clientHeight'>,
  threshold = RESUME_AUTOSCROLL_THRESHOLD,
): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= threshold;
}

export function ChatPage() {
  const { chatId } = useParams();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [chats, setChats] = useState<Chat[]>([]);
  const [archivedChats, setArchivedChats] = useState<Chat[]>([]);
  const [chatsLoaded, setChatsLoaded] = useState(false);
  const [archivedLoaded, setArchivedLoaded] = useState(false);
  const [viewedChat, setViewedChat] = useState<Chat | null>(null);
  const [chatsStatus, setChatsStatus] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [settledChatId, setSettledChatId] = useState<string>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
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
  const archivedChatsRef = useRef(archivedChats);
  const viewedChatRef = useRef(viewedChat);
  const isNearBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);

  const currentChat = chats.find((chat) => chat.id === chatId)
    ?? archivedChats.find((chat) => chat.id === chatId)
    ?? (viewedChat?.id === chatId ? viewedChat : undefined);
  const title = currentChat?.title || 'New chat';
  const messagesLoading = chatId !== undefined && settledChatId !== chatId;
  const activeTitle = chats.find((chat) => chat.id === chatId)?.title;
  const disabledTools = chatId
    ? chats.find((chat) => chat.id === chatId)?.disabledTools ?? []
    : newChatDisabledTools;

  function resetAutoScroll() {
    isNearBottomRef.current = true;
    lastScrollTopRef.current = scrollContainerRef.current?.scrollTop ?? 0;
  }

  useEffect(() => {
    currentChatId.current = chatId;
    if (chatId) setNewChatDisabledTools([]);
  }, [chatId]);

  useEffect(() => {
    archivedChatsRef.current = archivedChats;
  }, [archivedChats]);

  useEffect(() => {
    viewedChatRef.current = viewedChat;
  }, [viewedChat]);

  useEffect(() => {
    listChats()
      .then((loadedChats) => {
        setChats(loadedChats);
        setChatsLoaded(true);
        setChatsStatus('loaded');
      })
      .catch((reason: unknown) => {
        setChatsStatus('failed');
        setError(reason instanceof ApiError ? reason.message : 'Unable to load chats.');
      });
  }, []);

  useEffect(() => {
    if (!chatId || !chatsLoaded) return;
    if (chats.some((chat) => chat.id === chatId) || archivedChats.some((chat) => chat.id === chatId)) {
      return;
    }
    let ignore = false;
    getChat(chatId)
      .then((loadedChat) => {
        if (!ignore) setViewedChat(loadedChat);
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [archivedChats, chatId, chats, chatsLoaded]);

  useEffect(() => {
    let ignore = false;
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
              const latestLoadedMessages = loadedMessages.map((message) =>
                streamedAssistantById.get(message.id) ?? message);
              const streamedAssistantMessages = [...streamedAssistantById.values()]
                .filter((message) => !loadedIds.has(message.id));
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

  // Show the open chat's title in the browser tab. The cleanup restores the default
  // when the title changes and when this page unmounts, for example after sign-out.
  useEffect(() => {
    document.title = activeTitle ? `${activeTitle} · QuietChat` : 'QuietChat';
    return () => {
      document.title = 'QuietChat';
    };
  }, [activeTitle]);

  // The server creates a conversation with the first message, so a new chat is just the empty composer.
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
        ? current.map((item) => item.id === chat.id ? { ...item, disabledTools: chat.disabledTools } : item)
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
    setChats((current) => current.map((chat) => chat.id === id ? updatedChat : chat));
    setArchivedChats((current) => current.map((chat) => chat.id === id ? updatedChat : chat));
    setViewedChat((current) => current?.id === id ? updatedChat : current);
  }

  async function handleLoadArchivedChats() {
    if (archivedLoaded) return;
    try {
      const loaded = await listChats(true);
      setArchivedChats((current) => {
        const loadedIds = new Set(loaded.map((chat) => chat.id));
        return [...current.filter((chat) => !loadedIds.has(chat.id)), ...loaded];
      });
      setArchivedLoaded(true);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'Unable to load archived chats.');
    }
  }

  async function handleArchiveChat(id: string, archived: boolean) {
    try {
      const updatedChat = await archiveChat(id, archived);
      if (archived) {
        setChats((current) => current.filter((chat) => chat.id !== id));
        setArchivedChats((current) => [updatedChat, ...current.filter((chat) => chat.id !== id)]);
      } else {
        setArchivedChats((current) => current.filter((chat) => chat.id !== id));
        setChats((current) => [updatedChat, ...current.filter((chat) => chat.id !== id)]);
      }
      setViewedChat((current) => current?.id === id ? updatedChat : current);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : `Unable to ${archived ? 'archive' : 'unarchive'} chat.`);
    }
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
    setMessages((current) => [...current,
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
      const responseIsVisible = currentChatId.current === (responseChatId ?? submittedChatId)
        || (responseChatId !== undefined && startedChatId.current === responseChatId);
      if (responseIsVisible) {
        setError(reason instanceof ApiError ? reason.message : 'The assistant could not reply. Please try again.');
        setMessages((current) => current.filter((message) => message.id !== 'assistant-pending'));
      }
    } finally {
      setBusy(false);
    }
  }

  function openSidebar() {
    setSidebarOpen(true);
    setSidebarCollapsed(false);
  }

  function collapseSidebar() {
    setSidebarOpen(false);
    setSidebarCollapsed(true);
  }

  function applySuggestion(text: string) {
    setPrompt(text);
    input.current?.focus();
  }

  function refreshChat(chatId: string) {
    getChat(chatId)
      .then((updatedChat) => {
        setChats((current) => current.map((chat) => chat.id === chatId ? updatedChat : chat));
        setViewedChat((current) => current?.id === chatId ? updatedChat : current);
      })
      .catch(() => {});
  }

  function applyEvent(event: StreamEvent, submittedChatId?: string, responseChatId?: string, initialTools: string[] = []) {
    const responseIsVisible = currentChatId.current === (responseChatId ?? submittedChatId)
      || (responseChatId !== undefined && startedChatId.current === responseChatId);

    if (event.type === 'conversation') {
      if (event.conversationId === submittedChatId) {
        const sentChatId = event.conversationId;
        const archivedChat = archivedChatsRef.current.find((chat) => chat.id === sentChatId)
          ?? (viewedChatRef.current?.id === sentChatId ? viewedChatRef.current : undefined);
        if (archivedChat?.archivedAt) {
          setArchivedChats((current) => current.filter((chat) => chat.id !== sentChatId));
          setViewedChat((current) => current?.id === sentChatId ? { ...current, archivedAt: null } : current);
        }
        setChats((current) => {
          const sentChat = current.find((chat) => chat.id === sentChatId) ?? archivedChat;
          return sentChat
            ? [{ ...sentChat, archivedAt: null, updatedAt: new Date().toISOString() }, ...current.filter((chat) => chat.id !== sentChatId)]
            : current;
        });
        refreshChat(sentChatId);
        return;
      }
      setChats((current) => [{ id: event.conversationId, title: event.title, updatedAt: new Date().toISOString(), disabledTools: initialTools }, ...current]);
      refreshChat(event.conversationId);
      if (!responseIsVisible) return;
      startedChatId.current = event.conversationId;
      setSettledChatId(event.conversationId);
      navigate(`/chats/${event.conversationId}`, { replace: true });
    } else if (event.type === 'token') {
      if (!responseIsVisible) return;
      setMessages((current) => current.map((message) =>
        message.id === 'assistant-pending' ? { ...message, content: message.content + event.text } : message));
    } else if (event.type === 'tool') {
      if (!responseIsVisible) return;
      setActiveTools((current) => {
        const existing = current.filter((tool) => tool.name !== event.name);
        return [...existing, { name: event.name, status: event.status }];
      });
    } else if (event.type === 'done') {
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
      setChats((current) => current.map((chat) =>
        chat.id === event.conversationId ? { ...chat, title: event.title } : chat));
    } else if (event.type === 'error') {
      if (!responseIsVisible) return;
      setError(event.message);
      setMessages((current) => current.filter((message) => message.id !== 'assistant-pending'));
      setActiveTools([]);
    }
  }

  return (
    <div className="flex h-dvh min-h-120 bg-background">
      <ChatSidebar chats={chats} archivedChats={archivedChats} chatId={chatId} userName={user?.name} open={sidebarOpen} collapsed={sidebarCollapsed}
        onNewChat={newChat} onRenameChat={handleRenameChat} onArchiveChat={handleArchiveChat}
        status={chatsStatus} onLoadArchivedChats={handleLoadArchivedChats} onSignOut={() => void logout()}
        onClose={() => setSidebarOpen(false)} onCollapse={collapseSidebar} />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <AppHeader title={title} sidebarCollapsed={sidebarCollapsed} onMenuClick={openSidebar} messages={messages} busy={busy} />
        {currentChat?.archivedAt && (
          <div role="status" className="flex items-center justify-between gap-3 border-b border-border/60 bg-surface px-5 py-2.5 text-sm sm:px-10">
            <span className="text-muted">This conversation is archived.</span>
            <button
              type="button"
              onClick={() => void handleArchiveChat(currentChat.id, false)}
              className="rounded-full bg-accent px-3.5 py-1 text-xs font-medium text-accent-text transition-colors hover:bg-accent-hover"
            >
              Unarchive
            </button>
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
          {messagesLoading && chatsStatus !== 'loading' && <p role="status" className="sr-only">Loading…</p>}
          <MessageList messages={messages} loading={messagesLoading} busy={busy} activeTools={activeTools} onSuggestion={applySuggestion} />
          <div ref={bottom} />
        </section>
        <div className="w-full px-4 pb-4 sm:px-10 sm:pb-6">
          {error && <p role="alert" className="mx-auto mb-3 max-w-3xl px-2 text-sm text-danger">{error}</p>}
          <div className="mx-auto mb-2 max-w-3xl">
            <ChatToolsMenu key={chatId ?? 'new'} disabledTools={disabledTools} busy={busy}
              onLoad={loadChatTools} onChange={changeChatTools} />
          </div>
          <MessageInput value={prompt} busy={busy || savingTools} inputRef={input} voice={voice} onChange={setPrompt} onSubmit={submit} />
          <p className="mt-3 text-center text-xs text-muted">AI can make mistakes. Check important information.</p>
        </div>
      </main>
    </div>
  );
}
