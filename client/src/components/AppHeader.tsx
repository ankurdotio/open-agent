
import { useState } from 'react';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';
import type { Message } from '../api/chats.ts';
import { chatToMarkdown, chatTitleToFilename } from '../utils/chatMarkdown.ts';
import { createSharedChat } from '../api/sharedChat.ts';

type Props = {
  title: string;
  sidebarCollapsed: boolean;
  onMenuClick: () => void;
  messages?: readonly Message[];
  busy?: boolean;
  chatId?: string;
};

export function AppHeader({
  title,
  sidebarCollapsed,
  onMenuClick,
  messages = [],
  busy = false,
  chatId,
}: Props) {
  const [sharing, setSharing] = useState(false);
  const [shareMessage, setShareMessage] = useState('');
  const [shareUrl, setShareUrl] = useState('');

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

  async function shareChat() {
    if (!chatId || messages.length === 0 || busy || sharing) return;

    const confirmed = window.confirm(
      'Anyone with the share link can view this conversation. Only share it if you are comfortable making its contents public. Continue?',
    );

    if (!confirmed) return;

    setSharing(true);
    setShareMessage('');
    setShareUrl('');

    try {
      const { shareId } = await createSharedChat(chatId);
      const url = `${window.location.origin}/share/${shareId}`;

      setShareUrl(url);

      try {
        await navigator.clipboard.writeText(url);
        setShareMessage('Share link copied to clipboard.');
      } catch {
        setShareMessage('Share created. Copy the link below manually.');
      }
    } catch {
      setShareMessage('Unable to create the share link. Please try again.');
    } finally {
      setSharing(false);
    }
  }

  return (
    <header className="flex h-18 shrink-0 items-center gap-2 px-4 sm:px-6 lg:px-10">
      <IconButton label="Open sidebar" onClick={onMenuClick} className={sidebarCollapsed ? '' : 'md:hidden'}>
        <Icon name="panel" />
      </IconButton>

      <p className="min-w-0 flex-1 truncate px-2 text-[15px] font-medium">{title}</p>

      <IconButton
        label="Share conversation"
        onClick={() => void shareChat()}
        disabled={!chatId || messages.length === 0 || busy || sharing}
      >
        <Icon name="share" />
      </IconButton>

      <IconButton label="Export chat as Markdown" onClick={exportChat} disabled={messages.length === 0 || busy}>
        <Icon name="download" />
      </IconButton>

      <ThemeToggle />

      {shareMessage && (
        <div className="absolute right-4 top-20 z-50 max-w-sm rounded-lg border border-border bg-surface p-3 shadow-lg">
          <p role="status" className="text-sm">{shareMessage}</p>
          {shareUrl && (
            <div className="mt-2 flex items-center gap-2">
              <input
                aria-label="Share link"
                readOnly
                value={shareUrl}
                onFocus={(event) => event.currentTarget.select()}
                className="min-w-0 flex-1 rounded border border-border bg-background px-2 py-1 text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(shareUrl).then(
                    () => setShareMessage('Share link copied to clipboard.'),
                    () => setShareMessage('Please select and copy the share link manually.'),
                  );
                }}
                className="rounded border border-border px-2 py-1 text-xs"
              >
                Copy
              </button>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
