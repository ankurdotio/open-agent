import useOnlineStatus from '../hooks/useOnlineStatus.ts';
import OfflineBanner from '../components/OfflineBanner.tsx';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import { FindBar } from '../components/FindBar.tsx';
import { findMatches, nextMatchIndex } from '../utils/findMatches.ts';
import {
  buildQuotedMessage,
  MAX_MESSAGE_LENGTH,
  truncateQuote,
} from '../utils/quoteMessage.ts';
import {
  archiveChat,
  branchChat,
  getChat,
  listChats,
  listMessages,
  pinChat,
  renameChat,
  streamMessage,
  streamRegenerate,
  updateChatStyle,
  updateChatTools,
  type ActiveTool,
  type Chat,
  type ChatAttachment,
  type Message,
  type ResponseStyle,
} from '../api/chats.ts';
import { getTodayUsage, type DailyUsage } from '../api/usage.ts';
import { readSseStream, type StreamEvent } from '../api/sse.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { AppHeader } from '../components/AppHeader.tsx';
import { ChatSidebar } from '../components/ChatSidebar.tsx';
import { Icon } from '../components/Icon.tsx';
import { IconButton } from '../components/IconButton.tsx';
import { ChatToolsMenu } from '../components/ChatToolsMenu.tsx';
import { MessageInput } from '../components/MessageInput.tsx';
import { MessageList, type FollowUps } from '../components/MessageList.tsx';
import { QuickSwitcher } from '../components/QuickSwitcher.tsx';
import { SearchDialog } from '../components/SearchDialog.tsx';
import { ResponseStylePicker } from '../components/ResponseStylePicker.tsx';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition.ts';
import { ReplyAnnouncer } from '../components/ReplyAnnouncer.tsx';
import { useTextSize } from '../hooks/useTextSize.ts';
import { ShortcutsDialog } from "../components/ShortcutsDialog.tsx";
import { useShortcuts } from '../hooks/useShortcuts.ts';
import useBackgroundDoneTitle from '../hooks/useBackgroundDoneTitle.ts';

type ChatDialog = 'search' | 'switcher' | 'shortcuts';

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

function mergeReconciledMessages(currentMessages: Message[], savedMessages: Message[]): Message[] {
  const mergedMessages: Message[] = [];
  let savedIndex = 0;

  for (const currentMessage of currentMessages) {
    if (
      currentMessage.id === 'assistant-pending' ||
      currentMessage.id.startsWith('assistant-pending-') ||
      currentMessage.id === 'assistant-regenerating'
    ) {
      continue;
    }

    const matchIndex = savedMessages.findIndex((savedMessage, index) =>
      index >= savedIndex &&
      (savedMessage.id === currentMessage.id ||
        (currentMessage.role === 'user' &&
          savedMessage.role === 'user' &&
          savedMessage.content === currentMessage.content)));

    if (matchIndex >= 0) {
      mergedMessages.push(...savedMessages.slice(savedIndex, matchIndex + 1));
      savedIndex = matchIndex + 1;
    } else if (currentMessage.role === 'assistant') {
      mergedMessages.push(currentMessage);
    }
  }

  return [...mergedMessages, ...savedMessages.slice(savedIndex)];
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

// Chatpage Props type
interface ChatPageProps {
  onChatActivityChange?: (active: boolean) => void;
}

export function ChatPage({
  onChatActivityChange,
}: ChatPageProps) {
  const online = useOnlineStatus();
  const { chatId } = useParams();
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  const [chats, setChats] = useState<Chat[]>([]);
  const [archivedChats, setArchivedChats] = useState<Chat[]>([]);
  const [archivedLoaded, setArchivedLoaded] = useState(false);
  const [viewedChat, setViewedChat] = useState<Chat | null>(null);
  const [chatsStatus, setChatsStatus] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [settledChatId, setSettledChatId] = useState<string>();

  const [messages, setMessages] = useState<Message[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [quote, setQuote] = useState<string | null>(null);
  const draftKey = chatId ?? 'new';
  const prompt = drafts[draftKey] ?? '';
  const promptRef = useRef('');
  const promptRevisionRef = useRef(0);
  const [attachment, setAttachment] = useState<ChatAttachment>();
  const [webSearch, setWebSearch] = useState(false);
  const [attachmentResetKey, setAttachmentResetKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [dailyUsage, setDailyUsage] = useState<DailyUsage | null>(null);
  const [error, setError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const drawerWasOpen = useRef(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const [activeTools, setActiveTools] = useState<ActiveTool[]>([]);
  const [dialog, setDialog] = useState<ChatDialog | null>(null);
  const [newChatDisabledTools, setNewChatDisabledTools] = useState<string[]>([]);
  const [savingTools, setSavingTools] = useState(false);
  const [followUps, setFollowUps] = useState<(FollowUps & { conversationId: string }) | null>(null);
  const [newChatStyle, setNewChatStyle] = useState<ResponseStyle>('default');
  // Styles that are still being saved, by chat id, so a slow save only holds up its own chat.
  const [pendingStyles, setPendingStyles] = useState<Partial<Record<string, ResponseStyle>>>({});
  const { textSize, setTextSize } = useTextSize();
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [matchCount, setMatchCount] = useState(0);
  const findButtonRef = useRef<HTMLDivElement | null>(null);
  const lastScrolledFindKeyRef = useRef<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const startedChatId = useRef<string | null>(null);
  const savedStyleCount = useRef(0);
  const titleVersion = useRef(0);
  const currentChatId = useRef(chatId);
  const streamControllerRef = useRef<AbortController | null>(null);
  const archivedChatsRef = useRef(archivedChats);
  const viewedChatRef = useRef(viewedChat);
  const regenerationId = useRef(0);
  const regenerationInProgress = useRef(false);
  const isNearBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  // Counts sent messages so a finished older stream cannot change the state of a newer one.
  const latestStreamId = useRef(0);
  const manualNavigationRef = useRef(false);
  const currentChat = chats.find((chat) => chat.id === chatId)
    ?? archivedChats.find((chat) => chat.id === chatId)
    ?? (viewedChat?.id === chatId ? viewedChat : undefined);

  const activeTitle = currentChat?.title;
  const title = activeTitle || 'New chat';
  const messagesLoading = chatId !== undefined && settledChatId !== chatId;
  const disabledTools = chatId ? (currentChat?.disabledTools ?? []) : newChatDisabledTools;
  const savedStyle = chatId ? (currentChat?.style ?? 'default') : newChatStyle;
  const pendingStyle = chatId ? pendingStyles[chatId] : undefined;
  // Show a picked style right away, even though it is still being saved.
  const style = pendingStyle ?? savedStyle;
  const chatIsMissing = Boolean(chatId) && !currentChat;

  // null means there is no limit, or the usage is not loaded yet.
  const remaining =
    typeof dailyUsage?.limit === 'number' ? Math.max(dailyUsage.limit - dailyUsage.used, 0) : null;
  const resetTime = dailyUsage
    ? new Date(dailyUsage.resetAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
    : '';

  // Load the usage when the page opens and again after each reply.
  useEffect(() => {
    if (busy) return;
    getTodayUsage()
      .then(setDailyUsage)
      .catch(() => {}); // The note is optional; the server still enforces the limit.
  }, [busy]);

  // At the reset time, drop the old block even if the refresh fails. The server still decides.
  useEffect(() => {
    if (remaining !== 0 || !dailyUsage) return;
    const untilReset = Date.parse(dailyUsage.resetAt) - Date.now();
    // If this device's clock is ahead of the server, wait a minute instead of retrying at once.
    const timer = window.setTimeout(
      () => {
        setDailyUsage(null);
        getTodayUsage()
          .then(setDailyUsage)
          .catch(() => {});
      },
      untilReset > 0 ? untilReset : 60_000,
    );
    return () => window.clearTimeout(timer);
  }, [remaining, dailyUsage]);

  /** Marks today as used up when the server refused a reply because of the daily limit. */
  function applyDailyLimit(reason: unknown) {
    if (!(reason instanceof ApiError) || reason.status !== 429) return false;
    const resetAt = reason.errors.find((detail) => detail.field === 'resetAt')?.message;
    if (!resetAt) return false;
    setDailyUsage((current) => {
      const limit = current?.limit ?? 0;
      return { limit, used: limit, resetAt };
    });
    return true;
  }

  function setPrompt(value: string) {
    setDrafts((current) => ({ ...current, [draftKey]: value }));
  }

  function updatePrompt(value: string) {
    promptRef.current = value;
    promptRevisionRef.current += 1;
    setPrompt(value);
  }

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

  const voice = useSpeechRecognition({ value: prompt, onChange: updatePrompt, onError: setError });
  const abortVoice = voice.abort;

  function resetAutoScroll() {
    manualNavigationRef.current = false;
    isNearBottomRef.current = true;
    lastScrollTopRef.current = scrollContainerRef.current?.scrollTop ?? 0;
    setShowJumpToLatest(false);
  }

  function jumpToLatest() {
    isNearBottomRef.current = true;
    bottom.current?.scrollIntoView({ behavior: 'smooth' });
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

  const startManualNavigation = useCallback(() => {
    manualNavigationRef.current = true;
    isNearBottomRef.current = false;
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
// On Activity Change
  useEffect(() => {
    onChatActivityChange?.(busy);
  }, [busy, onChatActivityChange]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const scrollContainer = container;

    function finishManualNavigation() {
      if (!manualNavigationRef.current) return;
      manualNavigationRef.current = false;
      if (isNearBottom(scrollContainer, RESUME_AUTOSCROLL_THRESHOLD)) {
        isNearBottomRef.current = true;
      }
      lastScrollTopRef.current = scrollContainer.scrollTop;
    }

    container.addEventListener('scrollend', finishManualNavigation);
    return () => container.removeEventListener('scrollend', finishManualNavigation);
  }, []);

  useEffect(() => {
    currentChatId.current = chatId;
    setQuote(null);
    if (chatId) {
      setNewChatDisabledTools([]);
      setNewChatStyle('default');
    }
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
        setChatsStatus('loaded');
      })
      .catch((reason: unknown) => {
        setChatsStatus('failed');
        setError(reason instanceof ApiError ? reason.message : 'Unable to load chats.');
      });
  }, []);

  // The list only holds recent or active chats, so an older or archived chat opened by link is loaded here.
  useEffect(() => {
    if (!chatId || chatsStatus === 'loading' || !chatIsMissing) return;

    let ignore = false;

    getChat(chatId)
      .then((loadedChat) => {
        if (!ignore) setViewedChat(loadedChat);
      })
      .catch(() => {}); // Loading this chat's messages already reports the error.

    return () => {
      ignore = true;
    };
  }, [chatId, chatIsMissing, chatsStatus]);

  useEffect(() => {
    let ignore = false;
    regenerationId.current += 1;

    if (regenerationInProgress.current) {
      regenerationInProgress.current = false;
      setBusy(false);
    }

    // The first message navigates from /chats to /chats/:id while the reply is still streaming.
    const isStartedChatStream = chatId !== undefined && startedChatId.current === chatId;
    if (!isStartedChatStream) setActiveTools([]);
    abortVoice();
    setError('');
    setFollowUps(null);
    setAttachment(undefined);
    setWebSearch(false);

    if (!chatId) {
      setAnnouncement('');
      resetAutoScroll();
      setSettledChatId(undefined);
      setMessages([]);
    } else if (isStartedChatStream) {
      // A chat created by the first message already shows that message and its streaming reply.
      startedChatId.current = null;
    } else {
      setAnnouncement('');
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
                  .filter((message) =>
                    message.role === 'assistant' &&
                    message.id !== 'assistant-pending' &&
                    !message.id.startsWith('assistant-pending-') &&
                    message.id !== 'assistant-regenerating')
                  .map((message) => [message.id, message]),
              );

              const loadedIds = new Set(loadedMessages.map((message) => message.id));
              const latestLoadedMessages = loadedMessages.map((message) =>
                streamedAssistantById.get(message.id) ?? message);
              const streamedAssistantMessages = [...streamedAssistantById.values()]
                .filter((message) => !loadedIds.has(message.id));
              const pendingMessages = current.filter((message) =>
                message.id === 'assistant-pending' ||
                message.id.startsWith('assistant-pending-') ||
                message.id === 'assistant-regenerating');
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
      bottom.current?.scrollIntoView?.({ behavior: 'auto' });
    }
  }, [messages, chatId, followUps]);
  // Show the open chat's title in the browser tab. The cleanup restores the default
  // when the title changes and when this page unmounts, for example after sign-out.
  useEffect(() => {
    document.title = activeTitle ? `${activeTitle} · QuietChat` : 'QuietChat';

    return () => {
      document.title = 'QuietChat';
    };
  }, [activeTitle]);

  const markResponseDone = useBackgroundDoneTitle(activeTitle);

  // The server creates a conversation with the first message, so a new chat is just the empty composer.
  function newChat() {
    abortVoice();
    setDrafts((current) => ({ ...current, new: '' }));
    setError('');
    setAttachment(undefined);
    setWebSearch(false);
    setAttachmentResetKey((current) => current + 1);
    setSidebarOpen(false);
    setNewChatDisabledTools([]);
    setNewChatStyle('default');
    navigate('/chats');
  }

  function openDialog(next: ChatDialog) {
    setDialog((current) => current ?? next);
  }

  useShortcuts(
    {
      onNewChat() {
        newChat();
        input.current?.focus();
      },
      onFocusInput: () => input.current?.focus(),
      onOpenSwitcher: () => openDialog('switcher'),
      onOpenHelp: () => openDialog('shortcuts'),
    },
    input,
    dialog === null,
  );

  function storeChatTools(chat: Chat) {
    setChats((current) => {
      const existing = current.find((item) => item.id === chat.id);

      return existing
        ? current.map((item) =>
            item.id === chat.id ? { ...item, disabledTools: chat.disabledTools } : item,
          )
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

  async function changeStyle(next: ResponseStyle) {
    if (!chatId) {
      setNewChatStyle(next);
      return;
    }
    setError('');
    setPendingStyles((current) => ({ ...current, [chatId]: next }));
    try {
      const updatedChat = await updateChatStyle(chatId, next);
      savedStyleCount.current += 1;
      setChats((current) =>
        current.map((chat) => (chat.id === chatId ? { ...chat, style: updatedChat.style } : chat)));
      setArchivedChats((current) =>
        current.map((chat) => (chat.id === chatId ? { ...chat, style: updatedChat.style } : chat)));
      setViewedChat((current) =>
        current?.id === chatId ? { ...current, style: updatedChat.style } : current);
    } catch (reason) {
      if (currentChatId.current === chatId) {
        setError(reason instanceof ApiError ? reason.message : 'Unable to save the response style.');
      }
    } finally {
      setPendingStyles((current) => ({ ...current, [chatId]: undefined }));
    }
  }

  async function handleRenameChat(id: string, newTitle: string) {
    const updatedChat = await renameChat(id, newTitle);
    // A rename never changes the style, so keep the one shown here: it may be newer than this response.
    setChats((current) =>
      current.map((chat) => (chat.id === id ? { ...updatedChat, style: chat.style } : chat)),
    );

    setArchivedChats((current) =>
      current.map((chat) => (chat.id === id ? { ...updatedChat, style: chat.style } : chat)),
    );

    setViewedChat((current) =>
      current?.id === id ? { ...updatedChat, style: current.style } : current,
    );
  }

  async function handleLoadArchivedChats() {
    if (archivedLoaded) return;

    try {
      const loaded = await listChats(true);

      setArchivedChats((current) => {
        const loadedIds = new Set(loaded.map((chat) => chat.id));

        return [
          ...current.filter((chat) => !loadedIds.has(chat.id)),
          ...loaded,
        ];
      });

      setArchivedLoaded(true);
    } catch (reason) {
      setError(
        reason instanceof ApiError
          ? reason.message
          : 'Unable to load archived chats.',
      );
    }
  }

  async function handleBranch(messageId: string) {
    if (!chatId || busy) return;

    setError('');

    try {
      const newChat = await branchChat(chatId, messageId);

      setChats((current) => [
        newChat,
        ...current.filter((chat) => chat.id !== newChat.id),
      ]);

      setSidebarOpen(false);
      navigate(`/chats/${newChat.id}`);
    } catch (reason) {
      setError(
        reason instanceof ApiError
          ? reason.message
          : 'Unable to branch this conversation.',
      );
    }
  }
  async function handlePinChat(id: string, pinned: boolean) {
    const updatedChat = await pinChat(id, pinned);

    setChats((current) =>
      current.map((chat) => (chat.id === id ? { ...chat, pinnedAt: updatedChat.pinnedAt } : chat)),
    );
  }

  function stopGeneration() {
    streamControllerRef.current?.abort();
  }

  function finishAbortedResponse(submittedChatId?: string, responseChatId?: string, receivedConversation = false) {
    setAnnouncement('');
    setActiveTools([]);
    const responseIsVisible = currentChatId.current === (responseChatId ?? submittedChatId)
      || (responseChatId !== undefined && startedChatId.current === responseChatId);
    if (responseIsVisible) {
      setMessages((current) => current.flatMap((message) => {
        if (message.id !== 'assistant-pending' && !message.id.startsWith('assistant-pending-')) return [message];
        return message.content ? [{ ...message, id: crypto.randomUUID(), stopped: true }] : [];
      }));
    }
    if (!receivedConversation) {
      listChats().then(setChats).catch(() => {});
    }
  }

  async function handleArchiveChat(id: string, archived: boolean) {
    try {
      const updatedChat = await archiveChat(id, archived);

      if (archived) {
        setChats((current) => current.filter((chat) => chat.id !== id));

        setArchivedChats((current) => [
          updatedChat,
          ...current.filter((chat) => chat.id !== id),
        ]);
      } else {
        setArchivedChats((current) => current.filter((chat) => chat.id !== id));

        setChats((current) => [
          updatedChat,
          ...current.filter((chat) => chat.id !== id),
        ]);
      }

      setViewedChat((current) => (current?.id === id ? updatedChat : current));
    } catch (reason) {
      setError(
        reason instanceof ApiError
          ? reason.message
          : `Unable to ${archived ? 'archive' : 'unarchive'} chat.`,
      );
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const userText = prompt.trim();
    if (!online || !userText || busy || savingTools || pendingStyle) return;
    // With no messages left, keep the typed text. After the reset time, let the server decide.
    if (remaining === 0 && dailyUsage && Date.now() < Date.parse(dailyUsage.resetAt)) return;
    const content = buildQuotedMessage(quote ?? '', userText);
    if (Array.from(content).length > MAX_MESSAGE_LENGTH) {
      setError('Quote and message exceed the 4,000 character limit. Shorten your message or remove the quote.');
      return;
    }
    updatePrompt('');
    setQuote(null);
    setAttachment(undefined);
    setAttachmentResetKey((current) => current + 1);
    void sendMessage(content, attachment);
  }

  function sendFollowUp(text: string) {
    if (!online || busy || savingTools || pendingStyle) return;
    if (remaining === 0 && dailyUsage && Date.now() < Date.parse(dailyUsage.resetAt)) return;
    void sendMessage(text);
  }

  async function sendMessage(content: string, submittedAttachment?: ChatAttachment) {
    const submittedChatId = chatId;
    const submittedDisabledTools = disabledTools;
    const submittedStyle = style;
    const streamId = ++latestStreamId.current;
    const isLatest = () => latestStreamId.current === streamId;
    let responseChatId = chatId;
    let receivedConversation = false;

    const controller = new AbortController();
    streamControllerRef.current = controller;
    abortVoice();
    setFollowUps(null);
    const submittedWebSearch = webSearch;
    setWebSearch(false);
    setError('');
    setActiveTools([]);
    setBusy(true);
    setStreaming(true);
    setAnnouncement('QuietChat is replying');
    resetAutoScroll();
    const userMessageId = crypto.randomUUID();
    const pendingMessageId = `assistant-pending-${crypto.randomUUID()}`;
    let promptWasSaved = false;
    let responseReceived = false;
    let terminalEventReceived = false;
    let replyCompleted = false;
    let streamErrorMessage: string | undefined;
    let streamedText = '';
    const clearedPromptRevision = promptRevisionRef.current;
    setMessages((current) => [...current,
      { id: userMessageId, role: 'user', content, createdAt: new Date().toISOString() },
      { id: pendingMessageId, role: 'assistant', content: '' },
    ]);

    try {
      const response = await streamMessage(
        content,
        chatId,
        submittedAttachment,
        chatId ? undefined : submittedDisabledTools,
        submittedStyle,
        controller.signal,
        submittedWebSearch,
      );
      responseReceived = true;
      if (!response.body) throw new Error('The server did not start a response stream.');
      for await (const streamEvent of readSseStream(response.body)) {
        if (controller.signal.aborted) break;
        if (streamEvent.type === 'conversation') receivedConversation = true;
        applyEvent(
          streamEvent,
          submittedChatId,
          responseChatId,
          submittedDisabledTools,
          pendingMessageId,
          submittedStyle,
          controller,
          isLatest(),
        );
        if (streamEvent.type === 'conversation') {
          responseChatId = streamEvent.conversationId;
          promptWasSaved = true;
        } else if (streamEvent.type === 'token') {
          streamedText += streamEvent.text;
        } else if (streamEvent.type === 'done') {
          terminalEventReceived = true;
          replyCompleted = true;
          if (isLatest()) setBusy(false);
        } else if (streamEvent.type === 'error') {
          terminalEventReceived = true;
          streamErrorMessage = streamEvent.message;
        }
      }
      if (controller.signal.aborted) {
        finishAbortedResponse(submittedChatId, responseChatId, receivedConversation);
        return;
      }
      if (streamErrorMessage) throw new Error(streamErrorMessage);
      if (!terminalEventReceived) throw new Error('The response stream ended before the assistant finished.');
    } catch (reason) {
      if (controller.signal.aborted) {
        finishAbortedResponse(submittedChatId, responseChatId, receivedConversation);
        return;
      }
      // A failure after the answer arrived, or from an older stream, must not touch the newer state.
      if (replyCompleted || !isLatest()) return;
      if (applyDailyLimit(reason)) {
        // Nothing was saved, so put the text and file back and remove the unsent message.
        setDrafts((current) => ({ ...current, [draftKey]: current[draftKey] || content }));
        if (currentChatId.current === submittedChatId) setAttachment((current) => current ?? submittedAttachment);
        setMessages((current) =>
          current.filter((message) => message.id !== userMessageId && message.id !== pendingMessageId),
        );
        return;
      }

      const responseIsVisible =
        currentChatId.current === (responseChatId ?? submittedChatId) ||
        (responseChatId !== undefined && startedChatId.current === responseChatId);
      if (responseIsVisible) {
        setAnnouncement('');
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
        setActiveTools([]);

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
                setMessages((current) => mergeReconciledMessages(current, savedMessages));
              }
            } catch (reconcileReason: unknown) {
              const stillVisible = currentChatId.current === savedChatId
                || startedChatId.current === savedChatId;
              if (!wasCancelled && stillVisible) {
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
            setAttachment(submittedAttachment);
            input.current?.focus();
          }
        }
      }
    } finally {
      if (streamControllerRef.current === controller) {
        streamControllerRef.current = null;
        setStreaming(false);
      }
      // A regeneration may have started while this stream was still waiting for suggestions.
      if (isLatest()) setBusy(false);
    }
  }

  async function regenerate(messageId: string) {
    if (!chatId || busy) return;

    const messageIndex = messages.findIndex((message) => message.id === messageId);
    const targetMessage = messages[messageIndex];

    if (
      !targetMessage ||
      targetMessage.role !== 'assistant' ||
      targetMessage.stopped ||
      messageIndex !== messages.length - 1 ||
      messages[messageIndex - 1]?.role !== 'user'
    ) {
      return;
    }

    const temporaryId = 'assistant-regenerating';
    const requestId = ++regenerationId.current;

    regenerationInProgress.current = true;
    // The old answer's suggestions no longer apply, including any still on their way.
    latestStreamId.current += 1;
    setFollowUps(null);

    setError('');
    setActiveTools([]);
    setBusy(true);
    setAnnouncement('QuietChat is replying');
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
              message.id === temporaryId
                ? { ...message, content: message.content + event.text }
                : message,
            ),
          );
        } else if (event.type === 'tool') {
          if (event.status === 'started') setAnnouncement(`Using ${event.name.replace(/[_-]+/g, ' ')}`);
          setActiveTools((current) => {
            const existing = current.find((tool) => tool.id === event.id);
            const input = event.input ?? existing?.input;
            const updated: ActiveTool = {
              id: event.id,
              name: event.name,
              status: event.status,
              ...(input !== undefined ? { input } : {}),
            };
            return existing
              ? current.map((tool) => (tool.id === event.id ? updated : tool))
              : [...current, updated];
          });
        } else if (event.type === 'sources') {
          setMessages((current) =>
            current.map((message) =>
              message.id === temporaryId ? { ...message, sources: event.sources } : message,
            ),
          );
        } else if (event.type === 'done') {
          completed = true;
          setAnnouncement('Reply ready');

          setMessages((current) =>
            current
              .filter((message) => message.id !== temporaryId)
              .map((message) =>
                message.id === messageId
                  ? {
                      ...message,
                      id: event.messageId,
                      createdAt: event.createdAt,
                      content: event.text,
                      interrupted: false,
                      toolsUsed: event.toolsUsed,
                      toolSteps: event.toolSteps ?? [],
                      usage: event.usage,
                      sources: event.sources,
                      // The server clears the old rating because it was about the old answer.
                      rating: null,
                    }
                  : message,
              ),
          );

          setActiveTools([]);
          break;
        } else if (event.type === 'error') {
          completed = true;
          setAnnouncement('');
          setError(event.message);

          setMessages((current) =>
            current.filter((message) => message.id !== temporaryId),
          );

          setActiveTools([]);
          break;
        }
      }

      if (!completed) {
        throw new Error('The response stream ended before regeneration completed.');
      }
    } catch (reason) {
      if (requestId === regenerationId.current) {
        setAnnouncement('');
        // At the daily limit, the note above the message box shows the reset time, as for Send.
        if (!applyDailyLimit(reason)) {
          setError(
            reason instanceof ApiError
              ? reason.message
              : 'The assistant could not regenerate its answer. Please try again.',
          );
        }

        setMessages((current) =>
          current.filter((message) => message.id !== temporaryId),
        );

        setActiveTools([]);
      }
    } finally {
      if (requestId === regenerationId.current) {
        regenerationInProgress.current = false;
        setBusy(false);
        onChatActivityChange?.(false);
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
    updatePrompt(text);
    input.current?.focus();
  }

  function refreshChat(chatId: string) {
    const countBefore = savedStyleCount.current;
    const titleVersionBefore = titleVersion.current;
    getChat(chatId)
      .then((updatedChat) => {
        // A style saved while this request was loading is newer than the one in its response.
        const keepStyle = savedStyleCount.current !== countBefore;
        const keepTitle = titleVersion.current !== titleVersionBefore;
        const mergeChat = (chat: Chat) => ({
          ...updatedChat,
          ...(keepStyle ? { style: chat.style } : {}),
          ...(keepTitle ? { title: chat.title } : {}),
        });
        setChats((current) => current.map((chat) => (chat.id === chatId ? mergeChat(chat) : chat)));
        setArchivedChats((current) => current.map((chat) => (chat.id === chatId ? mergeChat(chat) : chat)));
        setViewedChat((current) => (current?.id === chatId ? mergeChat(current) : current));
      })
      .catch(() => {});
  }

  function applyEvent(
    event: StreamEvent,
    submittedChatId?: string,
    responseChatId?: string,
    initialTools: string[] = [],
    pendingMessageId = 'assistant-pending',
    initialStyle: ResponseStyle = 'default',
    controller?: AbortController,
    isLatestStream = true,
  ) {
    const responseIsVisible = currentChatId.current === (responseChatId ?? submittedChatId)
      || (responseChatId !== undefined && startedChatId.current === responseChatId);

    if (event.type === 'conversation') {
      if (event.conversationId === submittedChatId) {
        // Move the existing chat to the top after its message is saved.
        const sentChatId = event.conversationId;

        const archivedChat = archivedChatsRef.current.find(
          (chat) => chat.id === sentChatId,
        ) ?? (
          viewedChatRef.current?.id === sentChatId
            ? viewedChatRef.current
            : undefined
        );

        if (archivedChat?.archivedAt) {
          setArchivedChats((current) =>
            current.filter((chat) => chat.id !== sentChatId),
          );

          setViewedChat((current) =>
            current?.id === sentChatId
              ? { ...current, archivedAt: null }
              : current,
          );
        }

        setChats((current) => {
          const sentChat =
            current.find((chat) => chat.id === sentChatId) ?? archivedChat;

          return sentChat
            ? [
                {
                  ...sentChat,
                  archivedAt: null,
                  updatedAt: new Date().toISOString(),
                },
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
          style: initialStyle,
        },
        ...current.filter((chat) => chat.id !== event.conversationId),
      ]);

      refreshChat(event.conversationId);

      if (!responseIsVisible) return;

      // A new conversation already shows its first message and streaming reply.
      startedChatId.current = event.conversationId;
      setSettledChatId(event.conversationId);

      navigate(`/chats/${event.conversationId}`, { replace: true });
    } else if (event.type === 'token') {
      if (!responseIsVisible) return;
      setMessages((current) => current.map((message) =>
        message.id === pendingMessageId ? { ...message, content: message.content + event.text } : message));
    } else if (event.type === 'tool') {
      if (!responseIsVisible) return;
      if (event.status === 'started') setAnnouncement(`Using ${event.name.replace(/[_-]+/g, ' ')}`);
      setActiveTools((current) => {
        const existing = current.find((tool) => tool.id === event.id);
        const input = event.input ?? existing?.input;
        const updated: ActiveTool = {
          id: event.id,
          name: event.name,
          status: event.status,
          ...(input !== undefined ? { input } : {}),
        };
        return existing
          ? current.map((tool) => (tool.id === event.id ? updated : tool))
          : [...current, updated];
      });
    } else if (event.type === 'sources') {
      if (!responseIsVisible) return;

      setMessages((current) =>
        current.map((message) =>
          message.id === 'assistant-pending' ? { ...message, sources: event.sources } : message,
        ),
      );
    } else if (event.type === 'done') {
      if (controller && streamControllerRef.current === controller) setStreaming(false);
      markResponseDone();

      if (!responseIsVisible) return;
      setAnnouncement('Reply ready');
      setMessages((current) => {
        const reply: Message = {
          id: event.messageId,
          createdAt: event.createdAt,
          role: 'assistant',
          content: event.text,
          toolsUsed: event.toolsUsed,
          sources: event.sources,
          toolSteps: event.toolSteps ?? [],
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
      titleVersion.current += 1;
      setChats((current) =>
        current.map((chat) =>
          chat.id === event.conversationId
            ? { ...chat, title: event.title }
            : chat,
        ),
      );
    } else if (event.type === 'suggestions') {
      // Late suggestions are dropped once the user switches chats or sends another message.
      if (!responseIsVisible || !isLatestStream || event.conversationId !== responseChatId) return;
      setFollowUps({ conversationId: event.conversationId, messageId: event.messageId, suggestions: event.suggestions });
    } else if (event.type === 'error') {
      if (controller && streamControllerRef.current === controller) setStreaming(false);
      if (!responseIsVisible) return;
      setAnnouncement('');
      setError(event.message);
      setMessages((current) => current.filter((message) => message.id !== pendingMessageId));
      setActiveTools([]);
    }
  }

  useEffect(() => {
    const callback = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && sidebarOpen && window.matchMedia('(max-width: 767px)').matches) {
        collapseSidebar();
      }
    };
    window.addEventListener('keydown', callback);
    return () => window.removeEventListener('keydown', callback);
  }, [sidebarOpen]);

  useEffect(() => {
    if (!window.matchMedia('(max-width: 767px)').matches) return;

    if (!sidebarOpen) {
      if (!drawerWasOpen.current) return;
      drawerWasOpen.current = false;
      menuButtonRef.current?.focus()
      return 
    } 

    drawerWasOpen.current = true;
    const timer = window.setTimeout(() => {
      drawerRef.current?.focus();
    }, 0);

    return () => window.clearTimeout(timer);
  }, [sidebarOpen]);

  useEffect(() => {
    if (!sidebarOpen || !window.matchMedia('(max-width: 767px)').matches) return;

    function handleTab(event: KeyboardEvent) {
      if (event.key !== 'Tab') return;

      const drawer = drawerRef.current;
      if (!drawer) return;

      const focusable = Array.from(
        drawer.querySelectorAll<HTMLElement>(
          'a[href], button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((element) => element.getClientRects().length > 0);

      if (!focusable.length) {
        event.preventDefault();
        drawer.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleTab);
    return () => document.removeEventListener('keydown', handleTab);
  }, [sidebarOpen]);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)');

    const callback = (e: MediaQueryListEvent) => {
      if (!e.matches) setSidebarOpen(false);
    };

    media.addEventListener('change', callback);
    return () => media.removeEventListener('change', callback);
  }, []);

  return (
    <div className="chat-print-root flex h-dvh min-h-120 bg-background print:block print:h-auto print:min-h-0 print:overflow-visible print:bg-white">
      <ChatSidebar
        drawerRef={drawerRef}
        chats={chats}
        archivedChats={archivedChats}
        status={chatsStatus}
        chatId={chatId}
        userName={user?.name}
        open={sidebarOpen}
        collapsed={sidebarCollapsed}
        onNewChat={newChat}
        onOpenSwitcher={() => openDialog('switcher')}
        onRenameChat={handleRenameChat}
        onArchiveChat={handleArchiveChat}
        onLoadArchivedChats={handleLoadArchivedChats}
        onPinChat={handlePinChat}
        onSignOut={() => void logout()}
        onClose={() => setSidebarOpen(false)}
        onCollapse={collapseSidebar}
      />

      <main
        inert={sidebarOpen && window.matchMedia('(max-width: 767px)').matches}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        <ReplyAnnouncer message={announcement} />
        <AppHeader
          menuButtonRef={menuButtonRef}
          title={title}
          chatId={chatId}
          sidebarCollapsed={sidebarCollapsed}
          onMenuClick={openSidebar}
          onSearchClick={() => openDialog('search')}
          messages={messages}
          loading={messagesLoading}
          busy={busy}
          textSize={textSize}
          onTextSizeChange={setTextSize}

          onFindClick={() => setFindOpen((prev) => !prev)}
          findButtonRef={findButtonRef}
          onNavigateToMessage={startManualNavigation}
          onShortcutsClick={() => openDialog('shortcuts')}
        />
        {!online && <OfflineBanner />}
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
        {currentChat?.archivedAt && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 border-b border-border/60 bg-surface px-5 py-2.5 text-sm sm:px-10"
          >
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

        <div className="relative min-h-0 flex-1">
          <section
            data-chat-scroll-container="true"
            ref={scrollContainerRef}
            data-text-size={textSize}
            className="chat-message-scroll h-full overflow-y-auto px-5 pb-10 pt-4 sm:px-10 print:h-auto print:max-h-none print:flex-none print:overflow-visible print:px-0 print:pb-0 print:pt-0"
            onWheel={() => {
            manualNavigationRef.current = false;
          }}
          onTouchStart={() => {
            manualNavigationRef.current = false;
          }}
          onPointerDown={() => {
            manualNavigationRef.current = false;
          }}
          onKeyDown={(event) => {
            if (['PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
              manualNavigationRef.current = false;
            }
          }}
          onScroll={(event) => {
            if (manualNavigationRef.current) return;
              const container = event.currentTarget;
              const { scrollHeight, scrollTop, clientHeight } = container;
              const distance = scrollHeight - scrollTop - clientHeight;

              if (scrollTop < lastScrollTopRef.current && distance > SCROLL_UP_TOLERANCE) {
                isNearBottomRef.current = false;
                setShowJumpToLatest(true);
              } else if (isNearBottom(container, RESUME_AUTOSCROLL_THRESHOLD)) {
                isNearBottomRef.current = true;
                setShowJumpToLatest(false);
              }

              lastScrollTopRef.current = scrollTop;
            }}
          >
            {messagesLoading && chatsStatus !== 'loading' && (
              <p role="status" className="sr-only">
                Loading…
              </p>
            )}
            <h1 className="hidden print:block text-xl font-semibold mb-6 break-words">{title}</h1>
          <MessageList
                userName={user?.name}
              followUps={online && remaining !== 0 && followUps?.conversationId === chatId ? followUps : null}
              onFollowUp={sendFollowUp}
                conversationId={chatId}
                chatId={chatId}
              messages={messages}
              loading={messagesLoading}
              busy={busy || Boolean(pendingStyle)}
              activeTools={activeTools}
              onSuggestion={applySuggestion}
              onRegenerate={regenerate}
              onBranch={handleBranch}
              onQuote={(text) => setQuote(truncateQuote(text))}
            />
            <div ref={bottom} className="print:hidden" />
          </section>
          {showJumpToLatest && (
            <IconButton
              label="Jump to latest"
              onClick={jumpToLatest}
              className="print:hidden absolute bottom-5 left-1/2 z-10 -translate-x-1/2 border border-border bg-background shadow-md"
            >
              <Icon name="arrow-down" />
            </IconButton>
          )}
        </div>
        <div className="chat-composer w-full px-4 pb-4 sm:px-10 sm:pb-6 print:hidden">
          {error && (
            <p role="alert" className="mx-auto mb-3 max-w-3xl px-2 text-sm text-danger">
              {error}
            </p>
          )}
          <div className="mx-auto mb-2 flex max-w-3xl flex-wrap items-center gap-2">
            <ChatToolsMenu
              key={chatId ?? 'new'}
              disabledTools={disabledTools}
              busy={busy}
              onLoad={loadChatTools}
              onChange={changeChatTools}
            />
            <button type="button" aria-label="Web search" aria-pressed={webSearch}
              disabled={busy || voice.status !== 'idle'}
              onClick={() => setWebSearch((current) => !current)}
              className={`flex h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40 ${
                webSearch ? 'bg-accent-soft font-medium text-accent' : 'bg-field text-muted hover:bg-hover hover:text-text'
              }`}>
              <Icon name="search" className="size-[18px]" />
              <span>Web search</span>
            </button>
            <ResponseStylePicker
              style={style}
              disabled={busy || chatIsMissing}
              saving={Boolean(pendingStyle)}
              onChange={(next) => void changeStyle(next)}
            />
          </div>
          {remaining !== null && remaining <= 10 && (
            <p role="status" className="mx-auto mb-2 max-w-3xl px-2 text-sm text-muted">
              {remaining === 0
                ? `No messages left today. The limit resets on ${resetTime}.`
                : `${remaining} ${remaining === 1 ? 'message' : 'messages'} left today.`}
            </p>
          )}
          <MessageInput
            value={prompt}
            busy={busy || savingTools || Boolean(pendingStyle) || !online}
            streaming={streaming}
            sendBlocked={remaining === 0}
            attachment={attachment}
            attachmentResetKey={`${chatId ?? 'new'}:${attachmentResetKey}`}
            inputRef={input}
            voice={voice}
            quote={quote}
            onRemoveQuote={() => setQuote(null)}
            onChange={updatePrompt}
            onAttachmentChange={setAttachment}
            onSubmit={submit}
            onStop={stopGeneration}
          />

          <p className="mt-3 text-center text-xs text-muted">
            AI can make mistakes. Check important information.
          </p>
        </div>
      </main>
      <SearchDialog
        open={dialog === 'search'}
        onClose={() => setDialog(null)}
        onSelect={(result) => {
          setDialog(null);
          navigate(`/chats/${result.chatId}`);
        }}
      />
      {dialog === 'switcher' && (
        <QuickSwitcher
          chats={chats}
          onNewChat={newChat}
          onCloseSidebar={() => setSidebarOpen(false)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'shortcuts' && <ShortcutsDialog onClose={() => setDialog(null)} />}
    </div>
  );
}