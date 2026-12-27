import { useRef, useState } from 'react';
import type { Message } from '../api/chats.ts';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { StatusChip, ToolBadge } from './ToolBadge.tsx';
import { AvailableTools } from './AvailableTools.tsx';
import { endsWithYesNoQuestion } from '../utils/endsWithYesNoQuestion.ts';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import type { ReactNode } from 'react';
import { Skeleton } from './Skeleton.tsx';

type ActiveTool = { name: string; status: 'started' | 'finished' };

export type FollowUps = { messageId: string; suggestions: string[] };

type Props = {
  messages: Message[];
  loading?: boolean;
  busy: boolean;
  activeTools: ActiveTool[];
  onSuggestion: (text: string) => void;
  followUps?: FollowUps | null;
  onFollowUp?: (text: string) => void;
  onRegenerate: (messageId: string) => void;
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
  onRegenerate,
  followUps,
  onFollowUp,
}: Props) {
  if (loading) {
    return (
      <div data-testid="message-placeholders" aria-hidden="true" className="mx-auto max-w-3xl space-y-10">
        <Skeleton className="ml-auto h-14 w-1/2 rounded-card" />
        <Skeleton className="h-24 w-full rounded-card" />
        <Skeleton className="ml-auto h-14 w-2/5 rounded-card" />
        <Skeleton className="h-32 w-5/6 rounded-card" />
      </div>
    );
  }

  const latest = messages.at(-1);
  const latestIsAnswer =
    latest?.role === 'assistant' && latest.id !== 'assistant-pending' && latest.id !== 'assistant-regenerating';
  // Offer a quick "Yes" when the latest answer ends with a question like "Would you like me to…?".
  const offersYes = Boolean(onFollowUp) && latestIsAnswer && endsWithYesNoQuestion(latest.content);
  const followUpSuggestions = followUps && latest?.id === followUps.messageId ? followUps.suggestions : [];
  const replies = offersYes
    ? followUpSuggestions.filter((text) => text.toLowerCase() !== 'yes')
    : followUpSuggestions;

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
      {messages.map((message, index) => {
        const canRegenerate =
          !busy &&
          message.role === 'assistant' &&
          index === messages.length - 1 &&
          messages[index - 1]?.role === 'user';

        return message.role === 'user' ? (
          <article
            key={message.id}
            className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-card bg-accent px-5 py-3.5 leading-7 text-accent-text"
          >
            {message.content}
          </article>
        ) : (
          <AssistantMessage
            key={message.id}
            message={message}
            busy={busy}
            activeTools={activeTools}
            canRegenerate={canRegenerate}
            onRegenerate={() => onRegenerate(message.id)}
            onYes={offersYes && message.id === latest?.id ? () => onFollowUp?.('Yes') : undefined}
          />
        );
      })}
      {onFollowUp && replies.length > 0 && (
        <FollowUpChips suggestions={replies} disabled={busy} onPick={onFollowUp} />
      )}
    </div>
  );
}

/** Shows suggested next questions under the latest answer; picking one sends it. */
function FollowUpChips({ suggestions, disabled, onPick }: { suggestions: string[]; disabled: boolean; onPick: (text: string) => void }) {
  return (
    <div role="group" aria-label="Suggested replies" className="-mt-6 flex flex-wrap gap-2">
      {suggestions.map((text) => (
        <button key={text} type="button" disabled={disabled} onClick={() => onPick(text)}
          className="rounded-full bg-surface px-4 py-2 text-left text-sm transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50">
          {text}
        </button>
      ))}
    </div>
  );
}

function AssistantMessage({
  message,
  busy,
  activeTools,
  canRegenerate,
  onRegenerate,
  onYes,
}: {
  message: Message;
  busy: boolean;
  activeTools: ActiveTool[];
  canRegenerate: boolean;
  onRegenerate: () => void;
  onYes?: () => void;
}) {
  const pending = message.id === 'assistant-pending' || message.id === 'assistant-regenerating';
  const tools = pending
    ? activeTools
    : (message.toolsUsed ?? []).map((name) => ({ name, status: 'finished' as const }));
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
      {onYes && (
        <div className="mt-4 flex justify-end">
          <button type="button" disabled={busy} onClick={onYes}
            className="inline-flex items-center gap-2 rounded-full bg-surface px-5 py-2.5 text-sm transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50">
            <Icon name="reply" className="size-4 text-muted" />
            Yes
          </button>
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
          {canRegenerate && (
            <IconButton label="Regenerate answer" onClick={onRegenerate} className="size-9">
              <Icon name="refresh" className="size-[18px]" />
            </IconButton>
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
    <IconButton
      label={copied ? 'Copied' : 'Copy message'}
      onClick={() => void copy()}
      className="-ml-2.5 size-9"
    >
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

      <pre ref={codeRef}>{children}</pre>
    </div>
  );
}
