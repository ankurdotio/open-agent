import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';
import { CopyButton } from './MessageList.tsx';

type Messages = { id: string; role: 'user' | 'assistant'; content: string };

type Props = { messages: Messages[]; title: string; sidebarCollapsed: boolean; onMenuClick: () => void };


export function AppHeader({ messages, title, sidebarCollapsed, onMenuClick }: Props) {

  const conversationText = messages.map((message) => `${message.role}: ${message.content}`).join('\n\n');

  return (
    <header className="flex h-18 shrink-0 items-center gap-2 px-4 sm:px-6 lg:px-10">
      <IconButton label="Open sidebar" onClick={onMenuClick} className={sidebarCollapsed ? '' : 'md:hidden'}>
        <Icon name="panel" />
      </IconButton>
      <p className="min-w-0 flex-1 truncate px-2 text-[15px] font-medium">{title}</p>
      <CopyButton
        text={conversationText}
        label="Copy conversation"
        showLabel
        className="!inline-flex !h-10 !w-auto shrink-0 items-center whitespace-nowrap rounded-full px-3 text-sm text-muted-foreground transition-colors hover:bg-hover hover:text-text"

      />
      <ThemeToggle/>
    </header>
  );
}
