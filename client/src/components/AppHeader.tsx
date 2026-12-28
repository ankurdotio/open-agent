import { useState } from 'react';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';
import { CopyButton } from './MessageList.tsx';
import type { Message } from '../api/chats.ts';
import { chatToMarkdown, chatTitleToFilename } from '../utils/chatMarkdown.ts';
import { ApiError, exportUserData } from '../api/client.ts';

type Props = {
  title: string;
  loading?: boolean;
  sidebarCollapsed: boolean;
  onMenuClick: () => void;
  messages?: readonly Message[];
  onShortcutsClick?: () => void;
  busy?: boolean;
};

export function AppHeader({
  title,
  loading = false,
  sidebarCollapsed,
  onMenuClick,
  messages = [],
  busy = false,
  onShortcutsClick,
}: Props) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  const conversationText = messages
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
  return (
    <header className="flex h-18 shrink-0 items-center gap-2 px-4 sm:px-6 lg:px-10">
      <IconButton
        label="Open sidebar"
        onClick={onMenuClick}
        className={sidebarCollapsed ? '' : 'md:hidden'}
      >
        <Icon name="panel" />
      </IconButton>

      <p className="min-w-0 flex-1 truncate px-2 text-[15px] font-medium">
        {title}
      </p>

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
      <button
        type="button"
        onClick={() => void handleExportData()}
        disabled={exporting}
        className="rounded-full bg-field px-3 py-1.5 text-xs font-medium text-text transition-colors hover:bg-hover disabled:opacity-60"
      >
        {exporting ? 'Exporting…' : 'Export my data'}
      </button>
      <IconButton
        label="Export chat as Markdown"
        onClick={exportChat}
        disabled={messages.length === 0 || busy}
      >
        <Icon name="download" />
      </IconButton>
      {onShortcutsClick && (
        <IconButton label="Keyboard shortcuts" onClick={onShortcutsClick}>
          <Icon name="keyboard" />
        </IconButton>
      )}
      <ThemeToggle />
    </header>
  );
}
