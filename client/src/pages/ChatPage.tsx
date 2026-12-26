import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import { getChat, listChats, listMessages, renameChat, streamMessage, updateChatTools, type Chat, type Message } from '../api/chats.ts';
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
  const [chatsStatus, setChatsStatus] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [settledChatId, setSettledChatId] = useState<string>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [prompt, setPrompt] = useState('');
  const promptRef = useRef('');
  const promptRevisionRef = useRef(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeTools, setActiveTools] = useState<ActiveTool[]>([]);
  const [newChatDisabledTools, setNewChatDisabledTools] = useState<string[]>([]);
  const [savingTools, setSavingTools] = useState(false);
  const voice = useSpeechRecognition({ value: prompt, onChange: updatePrompt, onError: setError });
  const abortVoice = voice.abort;
  const bottom = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const startedChatId = useRef<string | null>(null);
  const currentChatId = useRef(chatId);
  const isNearBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const title = chats.find((chat) => chat.id === chatId)?.title || 'New chat';
  const messagesLoading = chatId !== undefined && settledChatId !== chatId;
  const activeTitle = chats.find((chat) => chat.id === chatId)?.title;
  const disabledTools = chatId
    ? chats.find((chat) => chat.id === chatId)?.disabledTools ?? []
    : newChatDisabledTools;

  function updatePrompt(value: string) {
    promptRef.current = value;
    promptRevisionRef.current += 1;
    setPrompt(value);
  }

  function resetAutoScroll() {
    isNearBottomRef.current = true;
    lastScrollTopRef.current = scrollContainerRef.current?.scrollTop ?? 0;
  }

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
    abortVoice();
    setError('');

    if (!chatId) {
      resetAutoScroll();
      setSettledChatId(undefined);
      setMessages([]);
    } else if (startedChatId.current === chatId) {
      // A chat created by the first message already shows that message and its streaming reply.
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
                  .filter((message) => message.role === 'assistant' && !message.id.startsWith('assistant-pending-'))
                  .map((message) => [message.id, message]),
              );
              const loadedIds = new Set(loadedMessages.map((message) => message.id));
              const latestLoadedMessages = loadedMessages.map((message) =>
                streamedAssistantById.get(message.id) ?? message);
              const streamedAssistantMessages = [...streamedAssistantById.values()]
                .filter((message) => !loadedIds.has(message.id));
              const pendingMessages = current.filter((message) => message.id.startsWith('assistant-pending-'));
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
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const content = prompt.trim();
    if (!content || busy || savingTools) return;
    const submittedChatId = chatId;
    const submittedDisabledTools = disabledTools;
    const userMessageId = crypto.randomUUID();
    const pendingMessageId = `assistant-pending-${crypto.randomUUID()}`;
    let responseChatId = chatId;
    let promptWasSaved = false;
    let responseReceived = false;
    let terminalEventReceived = false;
    let replyCompleted = false;
    let streamErrorMessage: string | undefined;
    let streamedText = '';
    abortVoice();
    promptRef.current = '';
    promptRevisionRef.current += 1;
    const clearedPromptRevision = promptRevisionRef.current;
    setPrompt('');
    setError('');
    setActiveTools([]);
    setBusy(true);
    resetAutoScroll();
    setMessages((current) => [...current,
      { id: userMessageId, role: 'user', content },
      { id: pendingMessageId, role: 'assistant', content: '' },
    ]);
    try {
      const response = await streamMessage(content, chatId, chatId ? undefined : submittedDisabledTools);
      responseReceived = true;
      if (!response.body) throw new Error('The server did not start a response stream.');
      for await (const streamEvent of readSseStream(response.body)) {
        applyEvent(streamEvent, submittedChatId, responseChatId, submittedDisabledTools, pendingMessageId);
        if (streamEvent.type === 'conversation') {
          responseChatId = streamEvent.conversationId;
          promptWasSaved = true;
        } else if (streamEvent.type === 'token') {
          streamedText += streamEvent.text;
        } else if (streamEvent.type === 'done') {
          terminalEventReceived = true;
          replyCompleted = true;
        } else if (streamEvent.type === 'error') {
          terminalEventReceived = true;
          streamErrorMessage = streamEvent.message;
        }
      }
      if (streamErrorMessage) throw new Error(streamErrorMessage);
      if (!terminalEventReceived) throw new Error('The response stream ended before the assistant finished.');
    } catch (reason) {
      const responseIsVisible = currentChatId.current === (responseChatId ?? submittedChatId)
        || (responseChatId !== undefined && startedChatId.current === responseChatId);
      if (responseIsVisible) {
        const wasCancelled = reason instanceof DOMException && reason.name === 'AbortError';
        const failureMessage = streamErrorMessage
          ?? (reason instanceof ApiError ? reason.message : 'The assistant could not reply. Please try again.');
        const interruptedMessage: Message | undefined = streamedText && !replyCompleted
          ? {
            id: pendingMessageId.replace('assistant-pending-', 'assistant-interrupted-'),
            role: 'assistant',
            content: streamedText,
            interrupted: true,
          }
          : undefined;
        if (!wasCancelled) setError(failureMessage);

        if (responseReceived || promptWasSaved) {
          setMessages((current) => [
            ...current.filter((message) => message.id !== pendingMessageId),
            ...(interruptedMessage ? [interruptedMessage] : []),
          ]);
          const savedChatId = responseChatId ?? submittedChatId;
          if (savedChatId) {
            try {
              const savedMessages = await listMessages(savedChatId);
              const stillVisible = currentChatId.current === savedChatId
                || startedChatId.current === savedChatId;
              if (stillVisible) {
                setMessages([
                  ...savedMessages,
                  ...(interruptedMessage ? [interruptedMessage] : []),
                ]);
              }
            } catch (reconcileReason: unknown) {
              if (!wasCancelled) {
                const reconcileMessage = reconcileReason instanceof ApiError
                  ? reconcileReason.message
                  : 'The saved message could not be refreshed.';
                setError(`${failureMessage} ${reconcileMessage}`);
              }
            }
          }
        } else {
          setMessages((current) => current.filter((message) =>
            message.id !== pendingMessageId && message.id !== userMessageId));
          if (!wasCancelled && promptRevisionRef.current === clearedPromptRevision && promptRef.current === '') {
            updatePrompt(content);
            input.current?.focus();
          }
        }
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
    updatePrompt(text);
    input.current?.focus();
  }

  function refreshChat(chatId: string) {
    getChat(chatId)
      .then((updatedChat) => setChats((current) => current.map((chat) => chat.id === chatId ? updatedChat : chat)))
      .catch(() => {});
  }

  function applyEvent(
    event: StreamEvent,
    submittedChatId?: string,
    responseChatId?: string,
    initialTools: string[] = [],
    pendingMessageId = 'assistant-pending',
  ) {
    const responseIsVisible = currentChatId.current === (responseChatId ?? submittedChatId)
      || (responseChatId !== undefined && startedChatId.current === responseChatId);

    if (event.type === 'conversation') {
      if (event.conversationId === submittedChatId) {
        // The server has saved the message, so move this chat to the top now instead of waiting
        // for the reply, which can be slow or fail. Use the id the server sent back, and do this
        // even when another chat is selected, so the sidebar always matches the server's order.
        const sentChatId = event.conversationId;
        setChats((current) => {
          const sentChat = current.find((chat) => chat.id === sentChatId);
          return sentChat
            ? [{ ...sentChat, updatedAt: new Date().toISOString() }, ...current.filter((chat) => chat.id !== sentChatId)]
            : current;
        });
        refreshChat(sentChatId);
        return;
      }
      setChats((current) => [{ id: event.conversationId, title: event.title, updatedAt: new Date().toISOString(), disabledTools: initialTools }, ...current]);
      refreshChat(event.conversationId);
      if (!responseIsVisible) return;
      // A new conversation already shows its first message and streaming reply, so don't reload them.
      startedChatId.current = event.conversationId;
      setSettledChatId(event.conversationId);
      navigate(`/chats/${event.conversationId}`, { replace: true });
    } else if (event.type === 'token') {
      if (!responseIsVisible) return;
      setMessages((current) => current.map((message) =>
        message.id === pendingMessageId ? { ...message, content: message.content + event.text } : message));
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
            .filter((message) => message.id !== pendingMessageId)
            .map((message) => (message.id === event.messageId ? reply : message));
        }
        if (current.some((message) => message.id === pendingMessageId)) {
          return current.map((message) => (message.id === pendingMessageId ? reply : message));
        }
        return [...current, reply];
      });
    } else if (event.type === 'title') {
      setChats((current) => current.map((chat) =>
        chat.id === event.conversationId ? { ...chat, title: event.title } : chat));
    } else if (event.type === 'error') {
      if (!responseIsVisible) return;
      setError(event.message);
      setMessages((current) => current.filter((message) => message.id !== pendingMessageId));
      setActiveTools([]);
    }
  }

  return (
    <div className="flex h-dvh min-h-120 bg-background">
      <ChatSidebar chats={chats} status={chatsStatus} chatId={chatId} userName={user?.name} open={sidebarOpen} collapsed={sidebarCollapsed}
        onNewChat={newChat} onRenameChat={handleRenameChat} onSignOut={() => void logout()} onClose={() => setSidebarOpen(false)}
        onCollapse={collapseSidebar} />
      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <AppHeader title={title} sidebarCollapsed={sidebarCollapsed} onMenuClick={openSidebar} messages={messages} busy={busy} />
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
          <MessageInput value={prompt} busy={busy || savingTools} inputRef={input} voice={voice} onChange={updatePrompt} onSubmit={submit} />
          <p className="mt-3 text-center text-xs text-muted">AI can make mistakes. Check important information.</p>
        </div>
      </main>
    </div>
  );
}
