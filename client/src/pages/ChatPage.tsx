import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import {
  getChat,
  listChats,
  listMessages,
  renameChat,
  streamMessage,
  updateChatTools,
  type Chat,
  type Message,
  assignChatToProject,
  removeChatFromProject,
  listProjectChats,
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
import {
  createProject,
  deleteProject,
  listProjects,
  renameProject,
  updateProjectInstructions,
  type Project,
} from '../api/projects.ts';
import useBackgroundDoneTitle from '../hooks/useBackgroundDoneTitle.ts';

type ActiveTool = { name: string; status: 'started' | 'finished' };

const SCROLL_UP_TOLERANCE = 4;
const RESUME_AUTOSCROLL_THRESHOLD = 24;
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'quietchat:sidebar-collapsed';
const DESKTOP_MEDIA_QUERY = '(min-width: 768px)';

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

export function ChatPage() {
  const { chatId, projectId } = useParams();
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

  const loadingMoreProjectChatsRef = useRef(false);
  const currentProjectIdRef = useRef(projectId);
  currentProjectIdRef.current = projectId;

  const voice = useSpeechRecognition({
    value: prompt,
    onChange: setPrompt,
    onError: setError,
  });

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

  const title = chats.find((chat) => chat.id === chatId)?.title || 'New chat';

  const messagesLoading = chatId !== undefined && settledChatId !== chatId;
  const activeTitle = chats.find((chat) => chat.id === chatId)?.title;
  const disabledTools = chatId
    ? (chats.find((chat) => chat.id === chatId)?.disabledTools ?? [])
    : newChatDisabledTools;

  const activeProject = projectId ? projects.find((project) => project.id === projectId) : undefined;

  function resetAutoScroll() {
    isNearBottomRef.current = true;
    lastScrollTopRef.current = scrollContainerRef.current?.scrollTop ?? 0;
  }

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
        if (!ignore) {
          setProjectChatsError(reason instanceof ApiError ? reason.message : 'Unable to load project chats.');
        }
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
    if (!projectId || !projectChatsHasMore || loadingMoreProjectChatsRef.current) return;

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

  // Show the open chat's title in the browser tab.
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
    setError('');
    setSidebarOpen(false);
    setNewChatDisabledTools([]);
    setProjectComposerOpen(!!projectId);

    navigate(projectId ? `/projects/${projectId}` : '/chats');
  }

  function storeChat(chat: Chat) {
    setChats((current) => {
      const existing = current.find((item) => item.id === chat.id);

      return existing
        ? current.map((item) => (item.id === chat.id ? { ...item, disabledTools: chat.disabledTools } : item))
        : [chat, ...current];
    });
  }

  async function loadChatTools() {
    if (chatId) storeChat(await getChat(chatId));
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

  async function handleRenameChat(id: string, newTitle: string) {
    const updatedChat = await renameChat(id, newTitle);

    setChats((current) => current.map((chat) => (chat.id === id ? updatedChat : chat)));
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
      const response = await streamMessage(
        content,
        chatId,
        chatId ? undefined : submittedDisabledTools,
        !chatId ? projectId : undefined,
      );

      if (!response.body) {
        throw new Error('The server did not start a response stream.');
      }

      for await (const streamEvent of readSseStream(response.body)) {
        applyEvent(streamEvent, submittedChatId, responseChatId, submittedDisabledTools);

        if (streamEvent.type === 'conversation') {
          responseChatId = streamEvent.conversationId;
        }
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
      .then((updatedChat) => {
        setChats((current) => current.map((chat) => (chat.id === chatId ? updatedChat : chat)));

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
  ) {
    const responseIsVisible =
      currentChatId.current === (responseChatId ?? submittedChatId) ||
      (responseChatId !== undefined && startedChatId.current === responseChatId);

    if (event.type === 'conversation') {
      if (event.conversationId === submittedChatId) {
        // The server has saved the message, so move this chat to the top instead of waiting
        // for the reply, which can be slow or fail. Use the id the server sent back, and do this
        // even when another chat is selected, so the sidebar always matches the server's order.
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

      // A new conversation already shows its first message and streaming reply, so don't reload them.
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
        projects={projects}
        projectsLoading={projectsLoading}
        onCreateProject={handleCreateProject}
        onRenameProject={handleRenameProject}
        onUpdateProjectInstructions={handleUpdateProjectInstructions}
        onDeleteProject={handleDeleteProject}
        onAssignChatToProject={handleAssignChatToProject}
      />

      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        {projectId && !projectComposerOpen ? (
          <>
            <AppHeader
              title={activeProject?.data.title ?? 'Project'}
              sidebarCollapsed={sidebarCollapsed}
              onMenuClick={openSidebar}
              messages={[]}
              busy={false}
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
              title={title}
              sidebarCollapsed={sidebarCollapsed}
              onMenuClick={openSidebar}
              messages={messages}
              busy={busy}
            />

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
          </>
        )}
      </main>
    </div>
  );
}
