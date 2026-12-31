import useOnlineStatus from '../hooks/useOnlineStatus.ts';
import OfflineBanner from '../components/OfflineBanner.tsx';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import { FindBar } from '../components/FindBar.tsx';
import { findMatches, nextMatchIndex } from '../utils/findMatches.ts';
import {
  getChat,
  listChats,
  listMessages,
  renameChat,
  streamMessage,
  updateChatTools,
  type ActiveTool,
  type Chat,
  type Message,
  assignChatToProject,
  removeChatFromProject,
  listProjectChats,
  branchChat,
  pinChat,
  streamRegenerate,
  updateChatStyle,
  type ChatAttachment,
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
import { ShortcutsDialog } from '../components/ShortcutsDialog.tsx';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition.ts';
import { ReplyAnnouncer } from '../components/ReplyAnnouncer.tsx';
import { useTextSize } from '../hooks/useTextSize.ts';
import { useShortcuts } from '../hooks/useShortcuts.ts';
import useBackgroundDoneTitle from '../hooks/useBackgroundDoneTitle.ts';
import {
  createProject,
  deleteProject,
  listProjects,
  renameProject,
  updateProjectInstructions,
  type Project,
} from '../api/projects.ts';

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
  const { chatId, projectId } = useParams();
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  const [chats, setChats] = useState<Chat[]>([]);
  const [chatsStatus, setChatsStatus] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [settledChatId, setSettledChatId] = useState<string>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const draftKey = chatId ?? 'new';
  const prompt = drafts[draftKey] ?? '';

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

  const [projects, setProjects] = useState<Project[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectComposerOpen, setProjectComposerOpen] = useState(false);
  const [editingInstructions, setEditingInstructions] = useState(false);
  const [instructionsDraft, setInstructionsDraft] = useState('');
  const [savingInstructions, setSavingInstructions] = useState(false);
  const [instructionsError, setInstructionsError] = useState('');

  const [projectChats, setProjectChats] = useState<Chat[]>([]);
  const [projectChatsPage, setProjectChatsPage] = useState(1);
  const [projectChatsHasMore, setProjectChatsHasMore] = useState(false);
  const [projectChatsLoading, setProjectChatsLoading] = useState(false);
  const [projectChatsError, setProjectChatsError] = useState('');
  const [loadingMoreProjectChats, setLoadingMoreProjectChats] = useState(false);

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
  const loadingMoreProjectChatsRef = useRef(false);
  const currentProjectIdRef = useRef(projectId);
  currentProjectIdRef.current = projectId;

  const bottom = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const startedChatId = useRef<string | null>(null);
  const savedStyleCount = useRef(0);
  const currentChatId = useRef(chatId);
  const streamControllerRef = useRef<AbortController | null>(null);
  const regenerationId = useRef(0);
  const regenerationInProgress = useRef(false);
  const isNearBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  // Counts sent messages so a finished older stream cannot change the state of a newer one.
  const latestStreamId = useRef(0);
  const manualNavigationRef = useRef(false);
  const currentChat = chats.find((chat) => chat.id === chatId);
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
  const activeProject = projectId ? projects.find((project) => project.id === projectId) : undefined;

  function setPrompt(value: string) {
    setDrafts((current) => ({ ...current, [draftKey]: value }));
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

  const voice = useSpeechRecognition({ value: prompt, onChange: setPrompt, onError: setError });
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
  // Load the first page whenever the active project changes.
  useEffect(() => {
    let ignore = false;

    setProjectChats([]);
    setProjectChatsPage(1);
    setProjectChatsHasMore(false);
    setProjectChatsError('');
    setProjectChatsLoading(!!projectId);
    setLoadingMoreProjectChats(false);
    loadingMoreProjectChatsRef.current = false;

    if (!projectId) {
      setProjectChatsLoading(false);
      return;
    }

    listProjectChats(projectId, 1)
      .then(({ conversations, pagination }) => {
        if (ignore) return;

        setProjectChats(conversations);
        setProjectChatsPage(pagination.page);
        setProjectChatsHasMore(pagination.hasMore);
      })
      .catch((reason: unknown) => {
        if (ignore) return;

        setProjectChatsError(reason instanceof ApiError ? reason.message : 'Unable to load project chats.');
      })
      .finally(() => {
        if (!ignore) setProjectChatsLoading(false);
      });

    return () => {
      ignore = true;
    };
  }, [projectId]);

  // Append the next page without replacing already-loaded chats.
  async function loadMoreProjectChats() {
    if (!projectId || !projectChatsHasMore || loadingMoreProjectChatsRef.current) {
      return;
    }

    const nextPage = projectChatsPage + 1;

    loadingMoreProjectChatsRef.current = true;
    setLoadingMoreProjectChats(true);
    setProjectChatsError('');

    try {
      const { conversations, pagination } = await listProjectChats(projectId, nextPage);

      if (currentProjectIdRef.current !== projectId) return;

      setProjectChats((current) => {
        const existingIds = new Set(current.map((chat) => chat.id));
        const newChats = conversations.filter((chat) => !existingIds.has(chat.id));

        return [...current, ...newChats];
      });

      setProjectChatsPage(pagination.page);
      setProjectChatsHasMore(pagination.hasMore);
    } catch (reason: unknown) {
      if (currentProjectIdRef.current === projectId) {
        setProjectChatsError(
          reason instanceof ApiError ? reason.message : 'Unable to load more project chats.',
        );
      }
    } finally {
      if (currentProjectIdRef.current === projectId) {
        loadingMoreProjectChatsRef.current = false;
        setLoadingMoreProjectChats(false);
      }
    }
  }

  useEffect(() => {
    setProjectComposerOpen(false);
  }, [projectId]);

  useEffect(() => {
    if (!activeProject) return;

    setInstructionsDraft(activeProject.data.instructions ?? '');
    setEditingInstructions(false);
    setInstructionsError('');
  }, [activeProject?.id, activeProject?.data.instructions]);

  useEffect(() => {
    currentChatId.current = chatId;

    if (chatId) {
      setNewChatDisabledTools([]);
      setNewChatStyle('default');
    }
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

  // The list only holds recent chats, so an older chat opened by its link is loaded here with its style.
  useEffect(() => {
    if (!chatId || chatsStatus === 'loading' || !chatIsMissing) return;

    getChat(chatId)
      .then((chat) =>
        setChats((current) => (current.some((item) => item.id === chat.id) ? current : [...current, chat])),
      )
      .catch(() => {});
  }, [chatId, chatIsMissing, chatsStatus]);

  useEffect(() => {
    listProjects()
      .then(setProjects)
      .catch((reason: unknown) => {
        setError(reason instanceof ApiError ? reason.message : 'Unable to load projects.');
      })
      .finally(() => setProjectsLoading(false));
  }, []);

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

  // The server creates a conversation with the first message.
  function newChat() {
    setNewChatStyle('default');
    abortVoice();
    setDrafts((current) => ({ ...current, new: '' }));
    setError('');
    setAttachment(undefined);
    setWebSearch(false);
    setAttachmentResetKey((current) => current + 1);
    setSidebarOpen(false);
    setNewChatDisabledTools([]);
    setProjectComposerOpen(!!projectId);

    navigate(projectId ? `/projects/${projectId}` : '/chats');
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

  function storeChat(chat: Chat) {
    setChats((current) => {
      const existing = current.find((item) => item.id === chat.id);

      return existing
        ? current.map((item) => (item.id === chat.id ? { ...item, ...chat } : item))
        : [chat, ...current];
    });
  }

  async function loadChatTools() {
    if (chatId) {
      storeChat(await getChat(chatId));
    }
  }

  async function changeChatTools(next: string[]) {
    if (!chatId) {
      setNewChatDisabledTools(next);
      return;
    }

    setSavingTools(true);

    try {
      storeChat(await updateChatTools(chatId, next));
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
        current.map((chat) => (chat.id === chatId ? { ...chat, style: updatedChat.style } : chat)),
      );
    } catch (reason) {
      if (currentChatId.current === chatId) {
        setError(reason instanceof ApiError ? reason.message : 'Unable to save the response style.');
      }
    } finally {
      setPendingStyles((current) => ({
        ...current,
        [chatId]: undefined,
      }));
    }
  }

  async function handleRenameChat(id: string, newTitle: string) {
    const updatedChat = await renameChat(id, newTitle);

    setChats((current) =>
      current.map((chat) => (chat.id === id ? { ...updatedChat, style: chat.style } : chat)),
    );
  }

  async function handleCreateProject(title: string, instructions: string) {
    const project = await createProject(title, instructions);

    setProjects((current) => [...current, project]);

    return project;
  }

  async function handleRenameProject(projectId: string, title: string) {
    const updatedProject = await renameProject(projectId, title);

    setProjects((current) => current.map((project) => (project.id === projectId ? updatedProject : project)));
  }

  async function handleUpdateProjectInstructions(projectId: string, instructions: string) {
    const updatedProject = await updateProjectInstructions(projectId, instructions);

    setProjects((current) => current.map((project) => (project.id === projectId ? updatedProject : project)));
  }

  async function saveProjectInstructions() {
    if (!activeProject || savingInstructions) return;

    setSavingInstructions(true);
    setInstructionsError('');

    try {
      await handleUpdateProjectInstructions(activeProject.id, instructionsDraft.trim());

      setEditingInstructions(false);
    } catch (reason) {
      setInstructionsError(reason instanceof Error ? reason.message : 'Unable to save instructions.');
    } finally {
      setSavingInstructions(false);
    }
  }

  async function handleDeleteProject(projectId: string) {
    await deleteProject(projectId);

    setProjects((current) => current.filter((project) => project.id !== projectId));

    setChats((current) =>
      current.map((chat) => (chat.projectId === projectId ? { ...chat, projectId: null } : chat)),
    );

    setProjectChats((current) => current.filter((chat) => chat.projectId !== projectId));
  }

  async function handleAssignChatToProject(targetChatId: string, projectId: string | null) {
    const updatedChat = projectId
      ? await assignChatToProject(targetChatId, projectId)
      : await removeChatFromProject(targetChatId);

    storeChat(updatedChat);

    setProjectChats((current) => {
      if (updatedChat.projectId !== projectId) {
        return current.filter((chat) => chat.id !== targetChatId);
      }

      return [updatedChat, ...current.filter((chat) => chat.id !== targetChatId)];
    });
  }

  async function handleBranch(messageId: string) {
    if (!chatId || busy) return;

    setError('');

    try {
      const newChat = await branchChat(chatId, messageId);

      setChats((current) => [newChat, ...current.filter((chat) => chat.id !== newChat.id)]);

      setSidebarOpen(false);
      navigate(`/chats/${newChat.id}`);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason.message : 'Unable to branch this conversation.');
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

    const responseIsVisible =
      currentChatId.current === (responseChatId ?? submittedChatId) ||
      (responseChatId !== undefined && startedChatId.current === responseChatId);

    if (responseIsVisible) {
      setMessages((current) =>
        current.flatMap((message) => {
          if (message.id !== 'assistant-pending') return [message];

          return message.content ? [{ ...message, id: crypto.randomUUID(), stopped: true }] : [];
        }),
      );
    }

    if (!receivedConversation) {
      listChats()
        .then(setChats)
        .catch(() => {});
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const content = prompt.trim();
    if (!online || !content || busy || savingTools || pendingStyle) return;
    // With no messages left, keep the typed text. After the reset time, let the server decide.
    if (remaining === 0 && dailyUsage && Date.now() < Date.parse(dailyUsage.resetAt)) return;
    setPrompt('');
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
    let answered = false;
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
    const sentMessageId = crypto.randomUUID();
    setMessages((current) => [
      ...current,
      { id: sentMessageId, role: 'user', content },
      { id: 'assistant-pending', role: 'assistant', content: '' },
    ]);

    try {
      const response = await streamMessage(
        content,
        chatId,
        submittedAttachment,
        chatId ? undefined : submittedDisabledTools,
        submittedStyle,
        !chatId ? projectId : undefined,
        controller.signal,
        submittedWebSearch,
      );

      if (!response.body) {
        throw new Error('The server did not start a response stream.');
      }

      for await (const streamEvent of readSseStream(response.body)) {
        if (controller.signal.aborted) break;

        if (streamEvent.type === 'conversation') {
          receivedConversation = true;
        }

        applyEvent(
          streamEvent,
          submittedChatId,
          responseChatId,
          submittedDisabledTools,
          submittedStyle,
          controller,
          isLatest(),
        );
        if (streamEvent.type === 'conversation') responseChatId = streamEvent.conversationId;
        // The answer is saved, so free the composer while the title and suggestions arrive.
        if (streamEvent.type === 'done') {
          answered = true;
          if (isLatest()) setBusy(false);
        }
      }

      if (controller.signal.aborted) {
        finishAbortedResponse(submittedChatId, responseChatId, receivedConversation);
      }
    } catch (reason) {
      if (controller.signal.aborted) {
        finishAbortedResponse(submittedChatId, responseChatId, receivedConversation);
        return;
      }
      // A failure after the answer arrived, or from an older stream, must not touch the newer state.
      if (answered || !isLatest()) return;
      if (applyDailyLimit(reason)) {
        // Nothing was saved, so put the text and file back and remove the unsent message.
        setDrafts((current) => ({ ...current, [draftKey]: current[draftKey] || content }));
        if (currentChatId.current === submittedChatId) setAttachment((current) => current ?? submittedAttachment);
        setMessages((current) =>
          current.filter((message) => message.id !== sentMessageId && message.id !== 'assistant-pending'),
        );
        return;
      }

      const responseIsVisible =
        currentChatId.current === (responseChatId ?? submittedChatId) ||
        (responseChatId !== undefined && startedChatId.current === responseChatId);

      if (responseIsVisible) {
        setAnnouncement('');
        setError(
          reason instanceof ApiError ? reason.message : 'The assistant could not reply. Please try again.',
        );

        setMessages((current) => current.filter((message) => message.id !== 'assistant-pending'));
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
                ? {
                    ...message,
                    content: message.content + event.text,
                  }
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
                      content: event.text,
                      toolsUsed: event.toolsUsed,
                      toolSteps: event.toolSteps ?? [],
                      usage: event.usage,
                      sources: event.sources,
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
        setAnnouncement('');
        // At the daily limit, the note above the message box shows the reset time, as for Send.
        if (!applyDailyLimit(reason)) {
          setError(
            reason instanceof ApiError
              ? reason.message
              : 'The assistant could not regenerate its answer. Please try again.',
          );
        }

        setMessages((current) => current.filter((message) => message.id !== temporaryId));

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
    setPrompt(text);
    input.current?.focus();
  }

  function refreshChat(chatId: string) {
    const countBefore = savedStyleCount.current;

    getChat(chatId)
      .then((updatedChat) => {
        const keepStyle = savedStyleCount.current !== countBefore;

        setChats((current) =>
          current.map((chat) => {
            if (chat.id !== chatId) return chat;

            return keepStyle ? { ...updatedChat, style: chat.style } : updatedChat;
          }),
        );

        setProjectChats((current) => {
          if (updatedChat.projectId !== projectId) {
            return current.filter((chat) => chat.id !== chatId);
          }

          return [updatedChat, ...current.filter((chat) => chat.id !== chatId)];
        });
      })
      .catch(() => {});
  }

  function applyEvent(
    event: StreamEvent,
    submittedChatId?: string,
    responseChatId?: string,
    initialTools: string[] = [],
    initialStyle: ResponseStyle = 'default',
    controller?: AbortController,
    isLatestStream = true,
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
                {
                  ...sentChat,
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

      startedChatId.current = event.conversationId;
      setSettledChatId(event.conversationId);

      navigate(`/chats/${event.conversationId}`, {
        replace: true,
      });
    } else if (event.type === 'token') {
      if (!responseIsVisible) return;
      setMessages((current) =>
        current.map((message) =>
          message.id === 'assistant-pending'
            ? {
                ...message,
                content: message.content + event.text,
              }
            : message,
        ),
      );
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
      if (controller && streamControllerRef.current === controller) {
        setStreaming(false);
      }

      markResponseDone();

      if (!responseIsVisible) return;
      setAnnouncement('Reply ready');
      setMessages((current) => {
        const reply: Message = {
          id: event.messageId,
          role: 'assistant',
          content: event.text,
          toolsUsed: event.toolsUsed,
          sources: event.sources,
          toolSteps: event.toolSteps ?? [],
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
    } else if (event.type === 'suggestions') {
      // Late suggestions are dropped once the user switches chats or sends another message.
      if (!responseIsVisible || !isLatestStream || event.conversationId !== responseChatId) return;
      setFollowUps({ conversationId: event.conversationId, messageId: event.messageId, suggestions: event.suggestions });
    } else if (event.type === 'error') {
      if (controller && streamControllerRef.current === controller) {
        setStreaming(false);
      }

      if (!responseIsVisible) return;
      setAnnouncement('');
      setError(event.message);

      setMessages((current) => current.filter((message) => message.id !== 'assistant-pending'));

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
        status={chatsStatus}
        chatId={chatId}
        userName={user?.name}
        open={sidebarOpen}
        collapsed={sidebarCollapsed}
        onNewChat={newChat}
        onOpenSwitcher={() => openDialog('switcher')}
        onRenameChat={handleRenameChat}
        onPinChat={handlePinChat}
        onSignOut={() => void logout()}
        onClose={() => setSidebarOpen(false)}
        onCollapse={collapseSidebar}
        projects={projects}
        projectsLoading={projectsLoading}
        onCreateProject={handleCreateProject}
        onRenameProject={handleRenameProject}
        onUpdateProjectInstructions={handleUpdateProjectInstructions}
        onDeleteProject={handleDeleteProject}
        onAssignChatToProject={handleAssignChatToProject}
      />

      <main
        inert={sidebarOpen && window.matchMedia('(max-width: 767px)').matches}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
      >
        <ReplyAnnouncer message={announcement} />
        {projectId && !projectComposerOpen ? (
          <>
            <AppHeader textSize={textSize} onTextSizeChange={setTextSize}
              title={activeProject?.data.title ?? 'Project'}
              sidebarCollapsed={sidebarCollapsed}
              menuButtonRef={menuButtonRef}
              onMenuClick={openSidebar}
              onSearchClick={() => openDialog('search')}
              messages={[]}
              busy={false}
              onShortcutsClick={() => openDialog('shortcuts')}
            />

            <section className="min-h-0 flex-1 overflow-y-auto px-5 py-8 sm:px-10">
              {projectsLoading ? (
                <p className="text-sm text-muted">Loading project...</p>
              ) : !activeProject ? (
                <p className="text-sm text-muted">Project not found.</p>
              ) : (
                <div className="mx-auto max-w-3xl space-y-8">
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0">
                      <h1 className="truncate text-2xl font-semibold text-text">
                        {activeProject.data.title}
                      </h1>
                      <p className="mt-1 text-sm text-muted">Project workspace</p>
                    </div>

                    <button
                      type="button"
                      onClick={newChat}
                      className="shrink-0 rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:opacity-90"
                    >
                      New chat
                    </button>
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-4">
                      <h2 className="text-sm font-semibold text-text">Project instructions</h2>

                      {!editingInstructions && (
                        <button
                          type="button"
                          onClick={() => setEditingInstructions(true)}
                          className="text-sm text-accent hover:underline"
                        >
                          Edit
                        </button>
                      )}
                    </div>

                    {editingInstructions ? (
                      <div className="space-y-3">
                        <textarea
                          value={instructionsDraft}
                          onChange={(event) => setInstructionsDraft(event.target.value)}
                          maxLength={4000}
                          rows={6}
                          placeholder="Add instructions for chats in this project..."
                          className="w-full resize-y rounded-lg border border-border bg-surface px-3 py-3 text-sm text-text outline-none focus:border-accent"
                        />

                        <div className="flex items-center justify-between gap-3">
                          <span className="text-xs text-muted">
                            {instructionsDraft.length}/4000 characters
                          </span>

                          <div className="flex gap-2">
                            <button
                              type="button"
                              disabled={savingInstructions}
                              onClick={() => {
                                setInstructionsDraft(activeProject.data.instructions ?? '');
                                setEditingInstructions(false);
                                setInstructionsError('');
                              }}
                              className="rounded-lg border border-border px-3 py-2 text-sm text-text hover:bg-surface disabled:opacity-50"
                            >
                              Cancel
                            </button>

                            <button
                              type="button"
                              disabled={savingInstructions || instructionsDraft.length > 4000}
                              onClick={() => void saveProjectInstructions()}
                              className="rounded-lg bg-accent px-3 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
                            >
                              {savingInstructions ? 'Saving...' : 'Save instructions'}
                            </button>
                          </div>
                        </div>

                        {instructionsError && (
                          <p role="alert" className="text-sm text-danger">
                            {instructionsError}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="rounded-lg border border-border bg-surface px-4 py-3">
                        {activeProject.data.instructions?.trim() ? (
                          <p className="whitespace-pre-wrap text-sm text-text">
                            {activeProject.data.instructions}
                          </p>
                        ) : (
                          <p className="text-sm text-muted">No project instructions added yet.</p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-3">
                    <h2 className="text-sm font-semibold text-text">Project chats</h2>

                    {projectChatsError && (
                      <p role="alert" className="text-sm text-danger">
                        {projectChatsError}
                      </p>
                    )}

                    {projectChatsLoading ? (
                      <p role="status" className="text-sm text-muted">
                        Loading project chats...
                      </p>
                    ) : projectChats.length === 0 ? (
                      <p className="text-sm text-muted">No chats in this project yet.</p>
                    ) : (
                      <>
                        <div className="divide-y divide-border rounded-lg border border-border">
                          {projectChats.map((chat) => (
                            <Link
                              key={chat.id}
                              to={`/chats/${chat.id}`}
                              className="block px-4 py-3 text-sm text-text hover:bg-surface"
                            >
                              {chat.title}
                            </Link>
                          ))}
                        </div>

                        {projectChatsHasMore && (
                          <div className="flex justify-center">
                            <button
                              type="button"
                              onClick={() => void loadMoreProjectChats()}
                              disabled={loadingMoreProjectChats}
                              className="rounded-lg border border-border px-4 py-2 text-sm text-text hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {loadingMoreProjectChats ? 'Loading...' : 'Load more'}
                            </button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </section>
          </>
        ) : (
          <>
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
              messages={messages}
              loading={messagesLoading}
              busy={busy || Boolean(pendingStyle)}
              activeTools={activeTools}
              onSuggestion={applySuggestion}
              onRegenerate={regenerate}
              onBranch={handleBranch}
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
            onChange={setPrompt}
            onAttachmentChange={setAttachment}
            onSubmit={submit}
            onStop={stopGeneration}
          />
          <p className="mt-3 text-center text-xs text-muted">
            AI can make mistakes. Check important information.
          </p>
        </div>
          </>
        )}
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