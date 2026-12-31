import { useState, type FormEvent, type RefObject } from 'react';
import { Link } from 'react-router-dom';
import type { Chat } from '../api/chats.ts';
import type { Project } from '../api/projects.ts';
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
  drawerRef?: RefObject<HTMLElement | null>;
  collapsed: boolean;
  projects: Project[];
  projectsLoading: boolean;
  onNewChat: () => void;
  onOpenSwitcher: () => void;
  onRenameChat: (chatId: string, title: string) => Promise<void>;
  onCreateProject: (title: string, instructions: string) => Promise<Project>;
  onRenameProject: (projectId: string, title: string) => Promise<void>;
  onUpdateProjectInstructions: (projectId: string, instructions: string) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onAssignChatToProject: (chatId: string, projectId: string | null) => Promise<void>;
  onPinChat: (chatId: string, pinned: boolean) => Promise<void>;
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

function PinIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-4"
    >
      <path d="m16 3 5 5-4 1-4 4v4l-2 2-2-6-5-5 2-2h4l4-4 2 1Z" />
      <path d="m3 21 7-7" />
    </svg>
  );
}

export function ChatSidebar({
  chats,
  status = 'loaded',
  chatId,
  userName,
  open,
  drawerRef,
  collapsed,
  onNewChat,
  onOpenSwitcher,
  onRenameChat,
  onPinChat,
  onSignOut,
  onClose,
  onCollapse,
  projects = [],
  projectsLoading = false,
  onCreateProject,
  onRenameProject,
  onUpdateProjectInstructions,
  onDeleteProject,
  onAssignChatToProject,
}: Props) {
  const [query, setQuery] = useState('');

  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState('');
  const [renameError, setRenameError] = useState('');
  const [savingRename, setSavingRename] = useState(false);

  const [pinningChatId, setPinningChatId] = useState<string | null>(null);
  const [pinError, setPinError] = useState('');

  const [creatingProject, setCreatingProject] = useState(false);
  const [projectTitle, setProjectTitle] = useState('');
  const [projectInstructions, setProjectInstructions] = useState('');
  const [projectError, setProjectError] = useState('');
  const [savingProject, setSavingProject] = useState(false);

  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [projectTitleDraft, setProjectTitleDraft] = useState('');
  const [projectInstructionsDraft, setProjectInstructionsDraft] = useState('');
  const [projectActionError, setProjectActionError] = useState('');
  const [savingProjectChanges, setSavingProjectChanges] = useState(false);

  const [openProjectMenuId, setOpenProjectMenuId] = useState<string | null>(null);
  const [openChatMenuId, setOpenChatMenuId] = useState<string | null>(null);
  const [assigningChatId, setAssigningChatId] = useState<string | null>(null);
  const [chatMenuError, setChatMenuError] = useState('');

  const search = query.trim().toLowerCase();

  const visibleChats = search
    ? chats.filter((chat) => (chat.title || 'New chat').toLowerCase().includes(search))
    : chats;

  const pinnedChats = visibleChats
    .filter((chat) => Boolean(chat.pinnedAt))
    .sort((a, b) => Date.parse(b.pinnedAt!) - Date.parse(a.pinnedAt!));

  const unpinnedChats = visibleChats.filter((chat) => !chat.pinnedAt);
  const unassignedChats = unpinnedChats.filter((chat) => !chat.projectId);
  const unassignedChatGroups = groupChatsByDate(unassignedChats, new Date());

  function startRename(chat: Chat) {
    setEditingChatId(chat.id);
    setTitleDraft(chat.title || 'New chat');
    setRenameError('');
    setOpenChatMenuId(null);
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

  async function togglePin(chat: Chat) {
    if (pinningChatId) return;

    setPinningChatId(chat.id);
    setPinError('');

    try {
      await onPinChat(chat.id, !chat.pinnedAt);
    } catch (reason) {
      setPinError(reason instanceof Error ? reason.message : 'Unable to update chat pin. Please try again.');
    } finally {
      setPinningChatId(null);
    }
  }

  async function saveProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (savingProject) return;

    const title = projectTitle.trim();
    const instructions = projectInstructions.trim();

    if (!title) {
      setProjectError('Project title is required.');
      return;
    }

    setSavingProject(true);
    setProjectError('');

    try {
      await onCreateProject(title, instructions);
      setProjectTitle('');
      setProjectInstructions('');
      setCreatingProject(false);
    } catch (reason) {
      setProjectError(
        reason instanceof Error ? reason.message : 'Unable to create project. Please try again.',
      );
    } finally {
      setSavingProject(false);
    }
  }

  function startEditProject(project: Project) {
    setEditingProjectId(project.id);
    setProjectTitleDraft(project.data.title);
    setProjectInstructionsDraft(project.data.instructions ?? '');
    setProjectActionError('');
    setOpenProjectMenuId(null);
  }

  async function saveProjectChanges(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!editingProjectId || savingProjectChanges) return;

    const title = projectTitleDraft.trim();
    const instructions = projectInstructionsDraft.trim();

    if (!title) {
      setProjectActionError('Project title is required.');
      return;
    }

    setSavingProjectChanges(true);
    setProjectActionError('');

    try {
      await onRenameProject(editingProjectId, title);
      await onUpdateProjectInstructions(editingProjectId, instructions);
      setEditingProjectId(null);
    } catch (reason) {
      setProjectActionError(reason instanceof Error ? reason.message : 'Unable to update project.');
    } finally {
      setSavingProjectChanges(false);
    }
  }

  async function removeProject(projectId: string) {
    if (!window.confirm('Delete this project? Chats assigned to it will be unassigned.')) {
      return;
    }

    try {
      await onDeleteProject(projectId);

      if (editingProjectId === projectId) {
        setEditingProjectId(null);
      }

      setOpenProjectMenuId(null);
    } catch (reason) {
      setProjectActionError(reason instanceof Error ? reason.message : 'Unable to delete project.');
    }
  }

  async function moveChat(chat: Chat, projectId: string | null) {
    if (assigningChatId) return;

    setAssigningChatId(chat.id);
    setChatMenuError('');

    try {
      await onAssignChatToProject(chat.id, projectId);
      setOpenChatMenuId(null);
    } catch (reason) {
      setChatMenuError(reason instanceof Error ? reason.message : 'Unable to update chat project.');
    } finally {
      setAssigningChatId(null);
    }
  }

  function renderChat(chat: Chat) {
    const active = chatId === chat.id;
    const chatTitle = chat.title || 'New chat';
    const pinned = Boolean(chat.pinnedAt);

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
            <p id={`chat-title-error-${chat.id}`} role="alert" className="mt-1 px-2 text-xs text-danger">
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
        className={`group relative flex items-center rounded-lg transition-colors ${
          active ? 'bg-surface' : 'hover:bg-hover'
        }`}
      >
        <Link
          to={`/chats/${chat.id}`}
          onClick={onClose}
          aria-current={active ? 'page' : undefined}
          className={`min-w-0 flex-1 truncate rounded-lg px-3 py-2.5 text-sm transition-colors ${
            active ? 'font-medium text-text' : 'text-muted hover:text-text'
          }`}
        >
          {chatTitle}
        </Link>

        <IconButton
          label={pinned ? `Unpin ${chatTitle}` : `Pin ${chatTitle}`}
          disabled={pinningChatId === chat.id}
          onClick={() => void togglePin(chat)}
          className="mr-0.5 size-8 opacity-100 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
        >
          <PinIcon />
        </IconButton>

        <button
          type="button"
          aria-label={`Options for ${chatTitle}`}
          aria-expanded={openChatMenuId === chat.id}
          onClick={() => {
            setOpenChatMenuId((current) => (current === chat.id ? null : chat.id));
            setChatMenuError('');
          }}
          className="mr-1 grid size-8 shrink-0 place-items-center rounded-full text-muted opacity-100 transition-opacity hover:bg-background hover:text-text md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100"
        >
          <Icon name="more-horizontal" className="size-4" />
        </button>

        {openChatMenuId === chat.id && (
          <div className="absolute right-2 top-full z-40 mt-1 w-48 rounded-lg border border-border bg-surface p-1 shadow-lg">
            <button
              type="button"
              onClick={() => startRename(chat)}
              className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-hover"
            >
              <Icon name="edit" className="size-4 text-muted" />
              Rename
            </button>

            <div className="my-1 border-t border-border" />

            <p className="px-3 py-2 text-xs font-medium text-muted">Move to project</p>

            {projects.length === 0 ? (
              <p className="px-3 py-2 text-xs text-muted">No projects available</p>
            ) : (
              projects.map((project) => (
                <button
                  key={project.id}
                  type="button"
                  disabled={assigningChatId === chat.id || chat.projectId === project.id}
                  onClick={() => void moveChat(chat, project.id)}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-hover disabled:opacity-50"
                >
                  <Icon name="folder" className="size-4 text-muted" />
                  <span className="min-w-0 flex-1 truncate">{project.data.title}</span>
                  {chat.projectId === project.id && <Icon name="check" className="size-4 text-accent" />}
                </button>
              ))
            )}

            {chat.projectId && (
              <>
                <div className="my-1 border-t border-border" />
                <button
                  type="button"
                  disabled={assigningChatId === chat.id}
                  onClick={() => void moveChat(chat, null)}
                  className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm text-muted hover:bg-hover disabled:opacity-50"
                >
                  Remove from project
                </button>
              </>
            )}

            {chatMenuError && (
              <p role="alert" className="px-3 py-2 text-xs text-danger">
                {chatMenuError}
              </p>
            )}

            {assigningChatId === chat.id && <p className="px-3 py-2 text-xs text-muted">Updating…</p>}
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      {open && (
        <button
          aria-label="Close menu"
          onClick={onClose}
          className="fixed inset-0 z-10 bg-overlay md:hidden print:hidden"
        />
      )}
      <aside
        role={window.matchMedia('(max-width: 767px)').matches && open ? 'dialog' : undefined}
        aria-modal={window.matchMedia('(max-width: 767px)').matches && open ? true : undefined}
        aria-label={window.matchMedia('(max-width: 767px)').matches && open ? 'Chat sidebar' : undefined}
        tabIndex={-1}
        ref={drawerRef}
        className={`${open ? 'translate-x-0' : '-translate-x-full max-md:invisible'} ${collapsed ? 'md:hidden' : ''} fixed inset-y-0 left-0 z-20 flex w-72 flex-col bg-sidebar px-4 py-5 transition-[translate,visibility] md:static md:translate-x-0 print:hidden`}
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

        <button
          type="button"
          aria-haspopup="dialog"
          aria-keyshortcuts="Control+k Meta+k"
          onClick={onOpenSwitcher}
          className="mt-3 flex min-h-10 items-center gap-2 rounded-full px-4 text-sm hover:bg-hover"
        >
          <Icon name="search" className="size-4" />
          Quick switcher
          <kbd aria-hidden="true" className="ml-auto rounded-md bg-surface px-2 py-1 font-sans text-xs text-muted">
            {/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}
          </kbd>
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

        <nav aria-label="Chats" className="-mx-1 flex-1 overflow-y-auto px-1 pb-1">
          {pinError && (
            <p role="alert" className="mt-3 px-4 text-xs text-danger">
              {pinError}
            </p>
          )}

          {pinnedChats.length > 0 && (
            <section>
              <h2 className="mb-2 mt-8 px-4 text-xs font-medium text-muted">Pinned</h2>

              <div className="space-y-1">{pinnedChats.map(renderChat)}</div>
            </section>
          )}

          <section>
            <div className="mb-2 mt-6 flex items-center justify-between px-4">
              <h2 className="text-xs font-medium text-muted">Projects</h2>

              <button
                type="button"
                onClick={() => {
                  setCreatingProject((current) => !current);
                  setProjectError('');
                }}
                className="rounded-full p-1 text-muted transition-colors hover:bg-hover hover:text-text"
                aria-label="Create project"
              >
                <Icon name="plus" className="size-4" />
              </button>
            </div>

            {creatingProject && (
              <form onSubmit={saveProject} className="mb-3 rounded-card bg-surface p-3">
                <label htmlFor="project-title" className="mb-1 block text-xs text-muted">
                  Project name
                </label>

                <input
                  id="project-title"
                  autoFocus
                  value={projectTitle}
                  onChange={(event) => setProjectTitle(event.target.value)}
                  placeholder="e.g. Website redesign"
                  className="h-10 w-full rounded-card bg-field px-3 text-sm"
                />

                <label htmlFor="project-instructions" className="mb-1 mt-3 block text-xs text-muted">
                  Instructions
                </label>

                <textarea
                  id="project-instructions"
                  value={projectInstructions}
                  onChange={(event) => setProjectInstructions(event.target.value)}
                  maxLength={4000}
                  rows={3}
                  placeholder="How should the assistant work in this project?"
                  className="w-full resize-y rounded-card bg-field p-3 text-sm"
                />

                {projectError && (
                  <p role="alert" className="mt-2 text-xs text-danger">
                    {projectError}
                  </p>
                )}

                <div className="mt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={savingProject}
                    onClick={() => setCreatingProject(false)}
                    className="rounded-full px-3 py-1.5 text-xs text-muted hover:bg-hover"
                  >
                    Cancel
                  </button>

                  <button
                    type="submit"
                    disabled={savingProject}
                    className="rounded-full bg-accent px-3 py-1.5 text-xs font-medium text-accent-text hover:bg-accent-hover disabled:opacity-60"
                  >
                    {savingProject ? 'Creating…' : 'Create'}
                  </button>
                </div>
              </form>
            )}

            {projectsLoading ? (
              <p className="px-4 py-2 text-xs text-muted">Loading projects…</p>
            ) : projects.length === 0 ? (
              <p className="px-4 py-2 text-xs text-muted">No projects yet</p>
            ) : (
              <div className="space-y-1">
                {projects.map((project) => {
                  const projectChats = unpinnedChats.filter((chat) => chat.projectId === project.id);

                  return (
                    <div key={project.id}>
                      {editingProjectId === project.id ? (
                        <form onSubmit={saveProjectChanges} className="rounded-card bg-surface p-3">
                          <label
                            htmlFor={`project-title-${project.id}`}
                            className="mb-1 block text-xs text-muted"
                          >
                            Project name
                          </label>

                          <input
                            id={`project-title-${project.id}`}
                            value={projectTitleDraft}
                            onChange={(event) => setProjectTitleDraft(event.target.value)}
                            maxLength={80}
                            className="h-10 w-full rounded-card bg-field px-3 text-sm"
                          />

                          <label
                            htmlFor={`project-instructions-${project.id}`}
                            className="mb-1 mt-3 block text-xs text-muted"
                          >
                            Instructions
                          </label>

                          <textarea
                            id={`project-instructions-${project.id}`}
                            value={projectInstructionsDraft}
                            onChange={(event) => setProjectInstructionsDraft(event.target.value)}
                            maxLength={4000}
                            rows={3}
                            className="w-full resize-y rounded-card bg-field p-3 text-sm"
                          />

                          {projectActionError && (
                            <p role="alert" className="mt-2 text-xs text-danger">
                              {projectActionError}
                            </p>
                          )}

                          <div className="mt-3 flex justify-end gap-2">
                            <button
                              type="button"
                              disabled={savingProjectChanges}
                              onClick={() => setEditingProjectId(null)}
                              className="rounded-full px-3 py-1.5 text-xs text-muted hover:bg-hover"
                            >
                              Cancel
                            </button>

                            <button
                              type="submit"
                              disabled={savingProjectChanges}
                              className="rounded-full bg-accent px-3 py-1.5 text-xs font-medium text-accent-text disabled:opacity-60"
                            >
                              {savingProjectChanges ? 'Saving…' : 'Save'}
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div
                          className={`group relative flex items-center gap-2 rounded-lg px-3 py-2 transition-colors ${
                            openProjectMenuId === project.id ? 'bg-hover' : 'hover:bg-hover'
                          }`}
                        >
                          <Icon name="folder" className="size-4 shrink-0 text-muted" />

                          <Link
                            to={`/projects/${project.id}`}
                            onClick={onClose}
                            className="min-w-0 flex-1 truncate text-left text-sm text-text hover:text-accent"
                          >
                            {project.data.title}
                          </Link>

                          <button
                            type="button"
                            aria-label={`Project options for ${project.data.title}`}
                            aria-expanded={openProjectMenuId === project.id}
                            onClick={() =>
                              setOpenProjectMenuId((current) => (current === project.id ? null : project.id))
                            }
                            className="grid size-8 shrink-0 place-items-center rounded-full text-muted opacity-0 transition-opacity hover:bg-surface hover:text-text focus-visible:opacity-100 group-hover:opacity-100"
                          >
                            <Icon name="more-horizontal" className="size-4" />
                          </button>

                          {openProjectMenuId === project.id && (
                            <div className="absolute right-2 top-full z-30 mt-1 w-36 rounded-lg border border-border bg-surface p-1 shadow-lg">
                              <button
                                type="button"
                                onClick={() => startEditProject(project)}
                                className="w-full rounded-md px-3 py-2 text-left text-sm hover:bg-hover"
                              >
                                Rename / Edit
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setOpenProjectMenuId(null);
                                  void removeProject(project.id);
                                }}
                                className="w-full rounded-md px-3 py-2 text-left text-sm text-danger hover:bg-hover"
                              >
                                Delete
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {projectChats.length > 0 && (
                        <div className="ml-5 mt-1 space-y-1 border-l border-border pl-3">
                          {projectChats.map(renderChat)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section>
            <h2 className="mb-2 mt-8 px-4 text-xs font-medium text-muted">Chat history</h2>

            {unassignedChatGroups.map((group) => (
              <div key={group.heading} className="mb-2">
                <h3 className="mb-2 px-4 text-xs text-muted">{group.heading}</h3>

                <div className="space-y-1">{group.chats.map(renderChat)}</div>
              </div>
            ))}
          </section>

          {status === 'loading' && (
            <div className="mt-8 space-y-1">
              <p role="status" className="sr-only">
                Loading…
              </p>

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
