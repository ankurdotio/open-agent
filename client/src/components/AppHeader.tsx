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
  const disabled = messages.length === 0 || busy;

  function exportChat() {
    if (disabled) return;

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

  function printChat() {
    if (disabled) return;
    window.print();
  }

  return (
    <header className="flex h-18 shrink-0 items-center gap-2 px-4 sm:px-6 lg:px-10 print:mb-6 print:h-auto print:border-b print:border-hover print:px-0 print:pb-4">
      <IconButton
        label="Open sidebar"
        onClick={onMenuClick}
        className={sidebarCollapsed ? 'print:hidden' : 'md:hidden print:hidden'}
      >
        <Icon name="panel" />
      </IconButton>
      <p className="min-w-0 flex-1 truncate px-2 text-[15px] font-medium print:overflow-visible print:whitespace-normal print:px-0 print:text-xl print:font-semibold">
        {title}
      </p>
      <div className="flex shrink-0 items-center gap-2 print:hidden">
        <IconButton label="Export chat as Markdown" onClick={exportChat} disabled={disabled}>
          <Icon name="download" />
        </IconButton>
        <IconButton label="Print chat" onClick={printChat} disabled={disabled}>
          <Icon name="printer" />
        </IconButton>
        <ThemeToggle />
      </div>
    </header>
  );
}
