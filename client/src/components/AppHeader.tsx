import type { RefObject } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { ApiError, exportUserData } from '../api/client.ts';
import { QuestionOutline } from './QuestionOutline.tsx';
import { ShareChatButton } from './ShareChatButton.tsx';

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

      {chatId && (
        <ShareChatButton chatId={chatId} disabled={messages.length === 0 || loading || busy} />
      )}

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

      <Link
        to="/prompts"
        className="rounded-full bg-field px-3 py-1.5 text-xs font-medium text-text transition-colors hover:bg-hover"
      >
        Saved prompts
      </Link>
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