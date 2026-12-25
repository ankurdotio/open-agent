import { useState, type FormEvent } from 'react';
import { request, setAccessToken } from '../api/client.ts';
import { useAuth } from '../auth/AuthContext.tsx';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';
import type { Message } from '../api/chats.ts';
import { chatToMarkdown, chatTitleToFilename } from '../utils/chatMarkdown.ts';

type Props = {
  title: string;
  sidebarCollapsed: boolean;
  onMenuClick: () => void;
  messages?: readonly Message[];
  busy?: boolean;
};

export function AppHeader({ title, sidebarCollapsed, onMenuClick, messages = [], busy = false }: Props) {
  const { user } = useAuth();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const googleReauthenticated = new URLSearchParams(window.location.search).get('google') === 'reauth';

  function exportChat() {
    if (messages.length === 0 || busy) return;

    const blob = new Blob([chatToMarkdown(title, messages)], { type: 'text/markdown' });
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
      setAccessToken(null);
      window.location.assign('/login');
    } catch (reason) {
      setDeleteError(
        reason instanceof Error ? reason.message : 'Unable to delete your account. Please try again.',
      );
    } finally {
      setDeleting(false);
    }
  }
  return (
    <>
      <header className="flex h-18 shrink-0 items-center gap-2 px-4 sm:px-6 lg:px-10">
        <IconButton
          label="Open sidebar"
          onClick={onMenuClick}
          className={sidebarCollapsed ? '' : 'md:hidden'}
        >
          <Icon name="panel" />
        </IconButton>

        <p className="min-w-0 flex-1 truncate px-2 text-[15px] font-medium">{title}</p>

        <IconButton
          label="Export chat as Markdown"
          onClick={exportChat}
          disabled={messages.length === 0 || busy}
        >
          <Icon name="download" />
        </IconButton>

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
      </header>
    </>
  );
}
