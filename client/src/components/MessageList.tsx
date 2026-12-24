import { useRef, useState } from 'react';
import type { Message } from '../api/chats.ts';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { StatusChip, ToolBadge } from './ToolBadge.tsx';
import { Skeleton } from './Skeleton.tsx';
import { AvailableTools } from './AvailableTools.tsx';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import type { ReactNode } from 'react';


type ActiveTool = {
  name: string;
  status: 'started' | 'finished';
};

type Props = {
  messages: Message[];
  loading?: boolean;
  busy: boolean;
  activeTools: ActiveTool[];
  onSuggestion: (text: string) => void;
  onEdit: (messageId: string, content: string) => void;
};

const suggestions = [
  'What time is it in Tokyo right now?',
  'What is 18% of 2,450?',
  'Help me plan a calm, focused workday',
  'Explain a tricky idea in simple words',
];

export function MessageList({
  messages,
  loading = false,
  busy,
  activeTools,
  onSuggestion,
  onEdit,
}: Props) {
  if (loading) {
    return (
      <div
        data-testid="message-placeholders"
        aria-hidden="true"
        className="mx-auto max-w-3xl space-y-10"
      >
        <Skeleton className="ml-auto h-14 w-1/2 rounded-card" />
        <Skeleton className="h-24 w-full rounded-card" />
        <Skeleton className="ml-auto h-14 w-2/5 rounded-card" />
        <Skeleton className="h-32 w-5/6 rounded-card" />
      </div>
    );
  }

  const latestUserMessageId = [...messages]
    .reverse()
    .find((message) => message.role === 'user')?.id;
  if (messages.length === 0) {
    return (
      <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center py-12 text-center has-[details[open]]:justify-start">
        <h1 className="font-display text-4xl leading-tight sm:text-5xl">What would you like to explore?</h1>
        <p className="mt-4 text-muted">Ask a question, work through an idea, or get help with a task.</p>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          {suggestions.map((text) => (
            <button
              key={text}
              type="button"
              onClick={() => onSuggestion(text)}
              className="rounded-full bg-surface px-5 py-2.5 text-sm transition-colors hover:bg-hover"
            >
              {text}
            </button>
          ))}
        </div>
        <AvailableTools />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-10">
      {messages.map((message) => message.role === 'user' ? (
        <UserMessage
          key={message.id}
          message={message}
          editable={message.id === latestUserMessageId}
          busy={busy}
          onEdit={onEdit}
        />
      ) : (
        <AssistantMessage key={message.id} message={message} busy={busy} activeTools={activeTools} />
      ))}
    </div>
  );
}


function UserMessage({
  message,
  editable,
  busy,
  onEdit,
}: {
  message: Message;
  editable: boolean;
  busy: boolean;
  onEdit: (messageId: string, content: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);

  function cancelEdit() {
    setDraft(message.content);
    setEditing(false);
  }

  function saveEdit() {
    const content = draft.trim();

    if (!content || content === message.content.trim() || busy) {
      return;
    }

    onEdit(message.id, content);
    setEditing(false);
  }

  if (editing) {
    return (
      <div className="ml-auto w-full max-w-[85%] space-y-3">
        <textarea
          aria-label="Edit message"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          disabled={busy}
          rows={Math.min(8, Math.max(3, draft.split('\n').length))}
          maxLength={4000}
          className="w-full resize-y rounded-card border border-border bg-surface px-5 py-3.5 leading-7 text-primary outline-none transition-colors focus:border-accent disabled:opacity-60"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={cancelEdit}
            disabled={busy}
            className="rounded-full px-4 py-2 text-sm text-muted transition-colors hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={saveEdit}
            disabled={busy || !draft.trim() || draft.trim() === message.content.trim()}
            className="rounded-full bg-accent px-4 py-2 text-sm text-accent-text transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Save and resend
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="group ml-auto w-fit max-w-[85%]">
      <article className="whitespace-pre-wrap rounded-card bg-accent px-5 py-3.5 leading-7 text-accent-text">
        {message.content}
      </article>
      {editable && (
        <div className="mt-1 flex justify-end">
          <button
            type="button"
            onClick={() => {
              setDraft(message.content);
              setEditing(true);
            }}
            disabled={busy}
            aria-label="Edit latest message"
            className="rounded-full px-3 py-1.5 text-xs text-muted opacity-0 transition-colors hover:bg-hover hover:text-primary focus-visible:opacity-100 group-hover:opacity-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Edit
          </button>
        </div>
      )}
    </div>
  );
}


function AssistantMessage({ message, busy, activeTools }: { message: Message; busy: boolean; activeTools: ActiveTool[] }) {
  const pending = message.id === 'assistant-pending';
  const tools = pending ? activeTools : (message.toolsUsed ?? []).map((name) => ({ name, status: 'finished' as const }));
  const thinking = pending && busy && !message.content && !tools.some((tool) => tool.status === 'started');

  return (
    <article>
      {(tools.length > 0 || thinking) && (
        <div className="mb-4 flex flex-wrap gap-2">
          {tools.map((tool) => (
            <ToolBadge key={tool.name} {...tool} />
          ))}
          {thinking && <StatusChip active>Thinking…</StatusChip>}
        </div>
      )}
      {message.content && (
        <div className="markdown-content leading-8">
          <ReactMarkdown
            rehypePlugins={[rehypeHighlight]}
            components={{
              pre: ({ children }) => <MarkdownCodeBlock>{children}</MarkdownCodeBlock>,
              img: () => null,
            }}
          >
            {message.content}
          </ReactMarkdown>
        </div>
      )}
      {!pending && message.content && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <CopyButton text={message.content} />
          {message.usage && (
            <span className="text-xs text-muted">
              {message.usage.isEstimated ? '~' : ''}
              {message.usage.inputTokens} in · {message.usage.outputTokens} out
              {message.usage.isEstimated ? ' (est.)' : ''}
            </span>
          )}
        </div>
      )}
    </article>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be blocked by the browser; the button simply stays unchanged.
    }
  }

  return (
    <IconButton label={copied ? 'Copied' : 'Copy message'} onClick={() => void copy()} className="-ml-2.5 size-9">
      <Icon name={copied ? 'check' : 'copy'} className="size-[18px]" />
    </IconButton>
  );
}

function MarkdownCodeBlock({ children }: { children: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const codeRef = useRef<HTMLPreElement>(null);

  async function copy() {
    try {
      const code = codeRef.current?.textContent ?? '';
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be blocked by the browser.
    }
  }

  return (
    <div className="relative my-4">
      <IconButton
        label={copied ? 'Copied' : 'Copy code'}
        onClick={() => void copy()}
        className="absolute right-2 top-2 size-8"
      >
        <Icon name={copied ? 'check' : 'copy'} />
      </IconButton>

      <pre ref={codeRef}>
        {children}
      </pre>
    </div>
  );
}
