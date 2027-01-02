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
  const [actionsOpen, setActionsOpen] = useState(false);
  const actionsTrigger = useRef<HTMLButtonElement>(null);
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

  function closeActions() {
    actionsTrigger.current?.focus();
    setActionsOpen(false);
  }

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
    <header className="relative flex min-h-16 shrink-0 items-center gap-1 px-4 py-2 sm:px-6 lg:px-10 print:hidden">
      <IconButton ref={menuButtonRef} label="Open sidebar" onClick={onMenuClick} className={sidebarCollapsed ? '' : 'md:hidden'}>
        <Icon name="panel" />
      </IconButton>
      <p className="min-w-0 flex-1 truncate px-2 text-[15px] font-medium">{title}</p>

      <IconButton label="Search messages" onClick={onSearchClick}>
        <Icon name="search" />
      </IconButton>
      {onFindClick && messages.length > 0 && (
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
      {userMessageCount >= 3 && (
        <IconButton ref={questionsTriggerRef} label="Questions" onClick={toggleQuestions} aria-expanded={questionsOpen}>
          <Icon name="list" />
        </IconButton>
      )}
      <div
        className="relative"
        onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setActionsOpen(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.shiftKey || !actionsOpen) return;
          event.stopPropagation();
          closeActions();
        }}
      >
        <IconButton ref={actionsTrigger} label="More actions" aria-expanded={actionsOpen}
          aria-controls={actionsOpen ? 'chat-actions' : undefined}
          onClick={() => setActionsOpen((open) => !open)}>
          <Icon name="more" />
        </IconButton>
        {actionsOpen && (
          <div id="chat-actions" className="absolute end-0 top-full z-10 mt-2 grid w-64 max-w-[calc(100vw-2rem)] gap-3 rounded-card border border-field bg-surface p-3 shadow-lg">
            <div className="flex flex-wrap items-center gap-1">
              <CopyButton text={conversationText} label="Copy conversation" disabled={messages.length === 0 || loading || busy} />
              <IconButton label="Export chat as Markdown" onClick={exportChat} disabled={messages.length === 0 || busy}>
                <Icon name="download" />
              </IconButton>
              <IconButton label="Print chat" onClick={() => window.print()} disabled={messages.length === 0 || busy}>
                <Icon name="printer" />
              </IconButton>
              {onShortcutsClick && (
                <IconButton label="Keyboard shortcuts" onClick={() => {
                  closeActions();
                  onShortcutsClick();
                }}>
                  <Icon name="keyboard" />
                </IconButton>
              )}
              <IconButton label="Custom instructions" aria-haspopup="dialog" onClick={() => {
                closeActions();
                setSettingsOpen(true);
              }}>
                <Icon name="settings" />
              </IconButton>
            </div>
            <div className="flex flex-wrap items-center gap-1 border-t border-field pt-2">
              <TextSizeControl value={textSize} onChange={onTextSizeChange} />
              <ThemeToggle />
              <Link
                to="/settings"
                aria-label="Settings"
                title="Settings"
                className="grid size-10 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-hover hover:text-text"
              >
                <Icon name="user" />
              </Link>
            </div>
            <Link to="/prompts" className="min-h-10 rounded-full px-3 py-2 text-start text-sm text-muted hover:bg-hover hover:text-text">
              Saved prompts
            </Link>
            <button type="button" onClick={() => void handleExportData()} disabled={exporting}
              className="min-h-10 rounded-full px-3 text-start text-sm text-muted hover:bg-hover hover:text-text disabled:opacity-60">
              {exporting ? 'Exporting…' : 'Export my data'}
            </button>
            {exportError && <p role="alert" className="px-3 text-sm text-danger">{exportError}</p>}
          </div>
        )}
      </div>
      {exportError && !actionsOpen && (
        <p role="alert" className="absolute end-4 top-full z-10 rounded-card bg-surface px-3 py-2 text-sm text-danger sm:end-6 lg:end-10">
          {exportError}
        </p>
      )}
      {settingsOpen && (
        <SettingsDialog onClose={() => {
          setSettingsOpen(false);
          actionsTrigger.current?.focus();
        }} />
      )}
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