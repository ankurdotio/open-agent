import type { RefObject } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { SettingsDialog } from './SettingsDialog.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';
import { CopyButton } from './MessageList.tsx';
import type { Message } from '../api/chats.ts';
import { chatToMarkdown, chatTitleToFilename } from '../utils/chatMarkdown.ts';
import { Link } from 'react-router-dom';
import TextSizeControl from './TextSizeControl.tsx';
import type { TextSize } from '../hooks/useTextSize';
import {
  ApiError,
  exportUserData,
  getAccessToken,
  request,
  setAccessToken,
} from '../api/client.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { clearDeletionRetry, saveDeletionRetry } from '../auth/deletionRetry.ts';

import { QuestionOutline } from './QuestionOutline.tsx';

type Props = {
  title: string;
  loading?: boolean;
  sidebarCollapsed: boolean;
  menuButtonRef?: RefObject<HTMLButtonElement | null>;
  onMenuClick: () => void;
  onSearchClick: () => void;
  messages?: readonly Message[];
  onShortcutsClick?: () => void;
  busy?: boolean;
  textSize: TextSize;
  onTextSizeChange: (size: TextSize) => void;
  onFindClick?: () => void;
  findDisabled?: boolean;
  findButtonRef?: RefObject<HTMLDivElement | null>;
  chatId?: string;
  onNavigateToMessage?: () => void;
};


export function AppHeader({
  title,
  loading = false,
  sidebarCollapsed,
  menuButtonRef,
  onMenuClick,
  onSearchClick,
  messages = [],
  onShortcutsClick,
  busy = false,
  textSize,
  onTextSizeChange,
  onFindClick,
  findDisabled = false,
  findButtonRef,
  chatId,
  onNavigateToMessage,
}: Props) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { user } = useAuth();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const googleReauthenticated = new URLSearchParams(window.location.search).get('google') === 'reauth';
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [questionsOpen, setQuestionsOpen] = useState(false);
  const questionsTriggerRef = useRef<HTMLButtonElement>(null);
  const previousChatIdRef = useRef(chatId);
  const questionsOpenRef = useRef(false);
  const userMessageCount = useMemo(
    () => messages.reduce((count, message) => count + (message.role === 'user' ? 1 : 0), 0),
    [messages],
  );
  const closeQuestions = useCallback(() => {
    setQuestionsOpen(false);
    questionsOpenRef.current = false;
    if (typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 767px)').matches) {
      window.requestAnimationFrame(() => questionsTriggerRef.current?.focus());
    }
  }, []);
  const toggleQuestions = useCallback(() => {
    setQuestionsOpen((open) => {
      questionsOpenRef.current = !open;
      return !open;
    });
  }, []);

  useEffect(() => {
    if (previousChatIdRef.current !== chatId) {
      previousChatIdRef.current = chatId;
      if (questionsOpenRef.current) closeQuestions();
      else setQuestionsOpen(false);
      return;
    }
  }, [chatId, closeQuestions]);

  useEffect(() => {
    questionsOpenRef.current = questionsOpen;
  }, [questionsOpen]);

  const conversationText = () => messages
    .map((message) => `${message.role}: ${message.content}`)
    .join('\n\n');

  function exportChat() {
    if (messages.length === 0 || busy) return;

    const blob = new Blob([chatToMarkdown(title, messages)], {
      type: 'text/markdown',
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = chatTitleToFilename(title);

    document.body.appendChild(link);
    link.click();
    link.remove();

    URL.revokeObjectURL(url);
  }

  async function deleteAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDeleteError('');
    setDeleting(true);
    try {
      await request('/auth/me', {
        method: 'DELETE',
        body: JSON.stringify(password ? { password } : {}),
      });
      clearDeletionRetry();
      setAccessToken(null);
      window.location.assign('/login');
    } catch (reason) {
      if (reason instanceof ApiError && reason.status >= 500) {
        const accessToken = getAccessToken();
        if (accessToken && user) saveDeletionRetry(accessToken, user);
      }
      setDeleteError(
        reason instanceof Error ? reason.message : 'Unable to delete your account. Please try again.',
      );
    } finally {
      setDeleting(false);
    }
  }

  async function handleExportData() {
    if (exporting) return;
    setExportError('');
    setExporting(true);
    try {
      await exportUserData();
    } catch (error) {
      setExportError(error instanceof ApiError ? error.message : 'Export failed. Check your connection.');
    } finally {
      setExporting(false);
    }
  }
  async function startGoogleReauth(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    setDeleteError('');
    try {
      const { authorizationUrl } = await request<{ authorizationUrl: string }>('/auth/google/reauth', {
        headers: { Accept: 'application/json' },
      });
      window.location.assign(authorizationUrl);
    } catch (reason) {
      setDeleteError(
        reason instanceof Error ? reason.message : 'Unable to start Google reauthentication.',
      );
    }
  }

  return (
    <header className="print:hidden relative flex min-h-18 shrink-0 flex-wrap items-center gap-2 px-4 py-2 xl:h-18 xl:flex-nowrap sm:px-6 xl:py-0 lg:px-10">
      <IconButton ref={menuButtonRef} label="Open sidebar" onClick={onMenuClick} className={sidebarCollapsed ? '' : 'md:hidden'}>
        <Icon name="panel" />
      </IconButton>
      <p className="min-w-0 flex-1 truncate px-2 text-[15px] font-medium">{title}</p>

      <IconButton label="Search messages" onClick={onSearchClick}>
        <Icon name="search" />
      </IconButton>
      <CopyButton
        text={conversationText}
        label="Copy conversation"
        disabled={messages.length === 0 || loading || busy}
        showLabel
        className="!inline-flex !h-10 !w-auto shrink-0 items-center whitespace-nowrap rounded-full px-3 text-sm text-muted-foreground transition-colors hover:bg-hover hover:text-text"
      />

      {exportError && (
        <p role="alert" className="text-xs text-danger">
          {exportError}
        </p>
      )}
      {onFindClick && (
        <div ref={findButtonRef} className="inline-flex">
          <button
            type="button"
            onClick={onFindClick}
            disabled={findDisabled || messages.length === 0}
            aria-label="Find in chat"
            title="Find in chat"
            className="rounded-full bg-field px-3 py-1.5 text-xs font-medium text-text transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            Find
          </button>
        </div>
      )}
      <button
        type="button"
        onClick={() => void handleExportData()}
        disabled={exporting}
        className="rounded-full bg-field px-3 py-1.5 text-xs font-medium text-text transition-colors hover:bg-hover disabled:opacity-60"
      >
        {exporting ? 'Exporting…' : 'Export my data'}
      </button>
      {userMessageCount >= 3 && (
        <IconButton ref={questionsTriggerRef} label="Questions" onClick={toggleQuestions} aria-expanded={questionsOpen}>
          <Icon name="list" />
        </IconButton>
      )}
      <IconButton
        label="Export chat as Markdown"
        onClick={exportChat}
        disabled={messages.length === 0 || busy}
      >
        <Icon name="download" />
      </IconButton>
      <IconButton label="Custom instructions" onClick={() => setSettingsOpen(true)}>
        <Icon name="settings" />
      </IconButton>
      <TextSizeControl value={textSize} onChange={onTextSizeChange} />
      <IconButton label="Print chat" onClick={() => window.print()} disabled={messages.length === 0 || busy}>
        <Icon name="printer" />
      </IconButton>
      {onShortcutsClick && (
        <IconButton label="Keyboard shortcuts" onClick={onShortcutsClick}>
          <Icon name="keyboard" />
        </IconButton>
      )}

        {user && (
          <button
            type="button"
            onClick={() => {
              setConfirmOpen(false);
              setDialogOpen(true);
            }}
            className="rounded-full px-3 py-2 text-sm font-medium text-muted transition-colors hover:bg-hover hover:text-text"
          >
            Account
          </button>
        )}

        {user && dialogOpen && (
          <div
            className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-overlay p-4"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !deleting) setDialogOpen(false);
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-account-title"
              className="my-auto w-full max-w-xl rounded-panel bg-surface p-5 shadow-xl sm:p-7"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 id="delete-account-title" className="font-display text-2xl">
                    {confirmOpen ? 'Delete your account?' : 'Account settings'}
                  </h2>
                  <p className="mt-1 text-sm text-muted">
                    {confirmOpen
                      ? 'Review the details before permanently deleting your account.'
                      : 'Manage your account and account-related settings.'}
                  </p>
                </div>

                <button
                  type="button"
                  aria-label="Close account settings"
                  disabled={deleting}
                  onClick={() => setDialogOpen(false)}
                  className="rounded-full px-3 py-1.5 text-lg text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-50"
                >
                  ×
                </button>
              </div>

              {!confirmOpen ? (
                <section className="mt-7 rounded-card border border-danger p-5">
                  <div className="flex items-center gap-2">
                    <span className="text-lg text-danger" aria-hidden="true">
                      !
                    </span>
                    <h3 className="font-semibold text-danger">Danger zone</h3>
                  </div>

                  <p className="mt-3 text-sm leading-6 text-muted">
                    Permanently remove your account, chats, and messages. This action cannot be undone.
                  </p>

                  <div className="mt-5 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteError('');
                        setConfirmOpen(true);
                      }}
                      className="rounded-full border border-danger px-5 py-2.5 text-sm font-medium text-danger transition-colors hover:bg-hover"
                    >
                      Delete account
                    </button>

                    <button
                      type="button"
                      onClick={() => setDialogOpen(false)}
                      className="rounded-full px-5 py-2.5 text-sm font-medium text-muted transition-colors hover:bg-hover hover:text-text"
                    >
                      Close
                    </button>
                  </div>
                </section>
              ) : (
                <>
                  <div className="mt-6 rounded-card border border-danger p-4">
                    <p className="text-sm leading-6 text-muted">
                      This permanently deletes your account, chats, and messages. This action cannot be
                      undone.
                    </p>

                    <div className="mt-3 rounded-card bg-hover px-3 py-2.5">
                      <p className="text-xs text-muted">Account being deleted</p>
                      <p className="mt-1 break-all text-sm font-medium text-text">{user.email}</p>
                    </div>
                  </div>

                  <form className="mt-6 space-y-5" onSubmit={(event) => void deleteAccount(event)}>
                    <div>
                      <label
                        className="block text-sm font-medium text-text"
                        htmlFor="delete-account-password"
                      >
                        Current password
                      </label>

                      <div className="relative mt-2">
                        <input
                          id="delete-account-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          placeholder="Enter your current password"
                          className="w-full rounded-card border border-muted/30 bg-field px-4 py-3 pr-12 text-sm text-text outline-none transition-colors placeholder:text-muted focus:border-accent"
                        />

                        <button
                          type="button"
                          onClick={() => setShowPassword((visible) => !visible)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted hover:text-text"
                        >
                          <Icon name={showPassword ? 'eye-off' : 'eye'} />
                        </button>
                      </div>

                      <p className="mt-2 text-xs text-muted">
                        Required for accounts registered with a password.
                      </p>
                    </div>

                    <div className="rounded-card border border-muted/30 bg-hover p-4">
                      <p className="text-sm font-medium text-text">Using Google sign-in?</p>

                      <p className="mt-2 text-sm leading-6 text-muted">
                        Google-only accounts must verify their identity again before deleting their account.
                      </p>

                      <a
                        className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-accent underline underline-offset-4 hover:opacity-80"
                        href="/api/auth/google/reauth"
                        onClick={(event) => void startGoogleReauth(event)}
                      >
                        Reauthenticate with Google
                        <span aria-hidden="true">↗</span>
                      </a>

                      <p className="mt-2 text-xs text-muted">
                        Complete Google verification to enable account deletion.
                      </p>
                    </div>

                    {deleteError && (
                      <p role="alert" className="rounded-card border border-danger p-3 text-sm text-danger">
                        {deleteError}
                      </p>
                    )}

                    <div className="flex flex-col-reverse gap-3 border-t border-muted/20 pt-5 sm:flex-row sm:justify-end">
                      <button
                        type="button"
                        onClick={() => setConfirmOpen(false)}
                        disabled={deleting}
                        className="rounded-full px-5 py-2.5 text-sm font-medium text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-50"
                      >
                        Cancel
                      </button>

                      <button
                        type="submit"
                        disabled={deleting || (user?.hasPassword ? !password.trim() : !googleReauthenticated)}
                        className="rounded-full border border-danger bg-danger px-5 py-2.5 text-sm font-medium text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {deleting ? 'Deleting…' : 'Delete account permanently'}
                      </button>
                    </div>
                  </form>
                </>
              )}
            </section>
          </div>
        )}

      <ThemeToggle />
      <Link
        to="/settings"
        aria-label="Settings"
        title="Settings"
        className="grid size-10 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-hover hover:text-text"
      >
        <Icon name="user" />
      </Link>
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
      <QuestionOutline
        open={questionsOpen}
        chatId={chatId}
        messages={messages}
        onClose={closeQuestions}
        onNavigate={onNavigateToMessage}
      />
    </header>
  );
}