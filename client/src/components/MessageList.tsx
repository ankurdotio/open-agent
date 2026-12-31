
import { useRef, useEffect, useId, memo, useState } from 'react';
import type { ActiveTool, Message } from '../api/chats.ts';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { StatusChip, ToolBadge, toolLabel } from './ToolBadge.tsx';
import { Skeleton } from './Skeleton.tsx';
import { AvailableTools } from './AvailableTools.tsx';
import { endsWithYesNoQuestion } from '../utils/endsWithYesNoQuestion.ts';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import { MarkdownCodeBlock } from './MarkdownCodeBlock.tsx';
import { TranslateMenu } from './TranslateMenu.tsx';

type Greeting = {
  fromHour: number;
  heading: string;
  reminder: string;
};

export type FollowUps = { messageId: string; suggestions: string[] };

type Props = {
  conversationId?: string;
  messages: Message[];
  loading?: boolean;
  busy: boolean;
  userName?: string;
  activeTools: ActiveTool[];
  onSuggestion: (text: string) => void;
  onEdit: (messageId: string, content: string) => void;
  followUps?: FollowUps | null;
  onFollowUp?: (text: string) => void;
  onBranch: (messageId: string) => void;
  onRegenerate: (messageId: string) => void;
};

type DisplayStep = {
  key: string;
  name: string;
  status: 'started' | 'finished';
  input: string;
};

const weekdayGreetings: Greeting[] = [
  {
    fromHour: 0,
    heading: 'Good Morning',
    reminder: 'A fresh weekday — what will you focus on?',
  },
  {
    fromHour: 12,
    heading: 'Good Afternoon',
    reminder: 'Keep your weekday momentum going.',
  },
  {
    fromHour: 17,
    heading: 'Good Evening',
    reminder: 'Finish your weekday strong.',
  },
  {
    fromHour: 20,
    heading: 'Good Night',
    reminder: 'Burning the midnight oil?',
  },
];

const weekendGreetings: Greeting[] = [
  {
    fromHour: 0,
    heading: 'Good Morning',
    reminder: 'Happy weekend — take it easy.',
  },
  {
    fromHour: 12,
    heading: 'Good Afternoon',
    reminder: 'Enjoy your weekend afternoon.',
  },
  {
    fromHour: 17,
    heading: 'Good Evening',
    reminder: 'A relaxing weekend evening.',
  },
  {
    fromHour: 20,
    heading: 'Good Night',
    reminder: 'Winding down for the weekend?',
  },
];

function greetingFor(date: Date): Greeting {
  const day = date.getDay();
  const isWeekend = day === 0 || day === 6;
  const schedule = isWeekend ? weekendGreetings : weekdayGreetings;
  const hour = date.getHours();
  let current = schedule[0];

  for (const greeting of schedule) {
    if (hour >= greeting.fromHour) current = greeting;
  }

  return current;
}

function isWeekend(date: Date): boolean {
  const day = date.getDay();
  return day === 0 || day === 6;
}

const suggestions = [
  'What time is it in Tokyo right now?',
  'What is 18% of 2,450?',
  'Help me plan a calm, focused workday',
  'Explain a tricky idea in simple words',
];

function isPersistedMessageId(id: string) {
  return /^[a-f\d]{24}$/i.test(id);
}

export function MessageList({
  conversationId,
  messages,
  loading = false,
  busy,
  activeTools,
  onSuggestion,
  onEdit,
  onBranch,
  userName,
  onRegenerate,
  followUps,
  onFollowUp,
}: Props) {
  const [greeting, setGreeting] = useState(() => greetingFor(new Date()));
  const [useWeekendAlternative] = useState(() => Math.random() < 0.2);

  useEffect(() => {
    if (messages.length > 0) return;

    const interval = window.setInterval(() => {
      setGreeting(greetingFor(new Date()));
    }, 60_000);

    return () => window.clearInterval(interval);
  }, [messages.length]);

  if (loading) {
    return (
      <div
        data-testid="message-placeholders"
        aria-hidden="true"
        className="mx-auto max-w-3xl space-y-10 print:hidden"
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

  const latest = messages.at(-1);

  const latestIsAnswer =
    latest?.role === 'assistant' &&
    latest.id !== 'assistant-pending' &&
    latest.id !== 'assistant-regenerating';

  const offersYes =
    Boolean(onFollowUp) &&
    latestIsAnswer &&
    endsWithYesNoQuestion(latest?.content ?? '');

  const followUpSuggestions =
    followUps && latest?.id === followUps.messageId
      ? followUps.suggestions
      : [];

  const replies = offersYes
    ? followUpSuggestions.filter((text) => text.toLowerCase() !== 'yes')
    : followUpSuggestions;

  if (messages.length === 0) {
    const weekendAlternative =
      Boolean(userName) && isWeekend(new Date()) && useWeekendAlternative;

    const heading = weekendAlternative
      ? `Happy weekend, ${userName}`
      : userName
        ? `${greeting.heading}, ${userName}`
        : 'What would you like to explore?';

    return (
      <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center py-12 text-center has-[details[open]]:justify-start">
        <h1 className="font-display text-4xl leading-tight sm:text-5xl">
          {heading}
        </h1>

        {!weekendAlternative && (
          <p className="mt-4 text-muted">{greeting.reminder}</p>
        )}

        <p className="mt-2 text-muted">
          Ask a question, work through an idea, or get help with a task.
        </p>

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
    <div className="chat-message-list mx-auto max-w-3xl space-y-10 print:max-w-none print:space-y-6">
      {messages.map((message, index) => {
        const canRegenerate =
          !busy &&
          message.role === 'assistant' &&
          !message.stopped &&
          index === messages.length - 1 &&
          messages[index - 1]?.role === 'user';

        return message.role === 'user' ? (
          <UserMessage
            key={message.id}
            message={message}
            editable={message.id === latestUserMessageId}
            busy={busy}
            onEdit={onEdit}
            onBranch={onBranch}
          />
        ) : (
          <AssistantMessage
            key={message.id}
            conversationId={conversationId}
            message={message}
            busy={busy}
            activeTools={activeTools}
            canRegenerate={canRegenerate}
            onRegenerate={() => onRegenerate(message.id)}
            onYes={
              offersYes && message.id === latest?.id
                ? () => onFollowUp?.('Yes')
                : undefined
            }
            onBranch={onBranch}
          />
        );
      })}

      {onFollowUp && replies.length > 0 && (
        <FollowUpChips
          suggestions={replies}
          disabled={busy}
          onPick={onFollowUp}
        />
      )}
    </div>
  );
}

function UserMessage({
  message,
  editable,
  busy,
  onEdit,
  onBranch,
}: {
  message: Message;
  editable: boolean;
  busy: boolean;
  onEdit: (messageId: string, content: string) => void;
  onBranch: (messageId: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.content);

  function startEditing() {
    setDraft(message.content);
    setEditing(true);
  }

  function cancelEditing() {
    setDraft(message.content);
    setEditing(false);
  }

  function saveEditing() {
    const content = draft.trim();

    if (!content || content === message.content) {
      setEditing(false);
      return;
    }

    onEdit(message.id, content);
    setEditing(false);
  }

  return (
    <article
  data-user-message="true"
  data-message-id={message.id}
  tabIndex={-1}
  className="flex justify-end"
>
      <div className="max-w-[85%] min-w-0">
        {editing ? (
          <div className="w-full space-y-3">
            <textarea
              aria-label="Edit message"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              disabled={busy}
              rows={Math.max(3, Math.min(10, draft.split('\n').length + 1))}
              className="w-full resize-y rounded-card border border-border bg-surface p-4 text-sm leading-7 focus:outline-none focus:ring-2 focus:ring-accent"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={cancelEditing}
                disabled={busy}
                className="rounded-full px-4 py-2 text-sm hover:bg-hover disabled:opacity-50"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={saveEditing}
                disabled={busy || !draft.trim()}
                className="rounded-full bg-accent px-4 py-2 text-sm text-accent-text hover:opacity-90 disabled:opacity-50"
              >
                Save and resend
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="whitespace-pre-wrap break-words rounded-2xl bg-accent px-5 py-3 leading-7 text-accent-text">
              {message.content}
            </div>

            <CopyButton text={message.content} />

            {editable && (
              <div className="mt-1 flex justify-end">
                <IconButton
                  label="Edit latest message"
                  onClick={startEditing}
                  disabled={busy}
                  className="size-9"
                >
                  <Icon name="edit" className="size-[18px]" />
                </IconButton>
              </div>
            )}
          </>
        )}

        {!editing && !busy && isPersistedMessageId(message.id) && (
          <div className="mt-1 flex justify-end">
            <IconButton
              label="Branch from this message"
              onClick={() => onBranch(message.id)}
              className="size-9"
            >
              <Icon name="git-branch" />
            </IconButton>
          </div>
        )}
      </div>
    </article>
  );
}

/** Shows suggested next questions under the latest answer; picking one sends it. */
function FollowUpChips({
  suggestions,
  disabled,
  onPick,
}: {
  suggestions: string[];
  disabled: boolean;
  onPick: (text: string) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Suggested replies"
      className="-mt-6 flex flex-wrap gap-2"
    >
      {suggestions.map((text) => (
        <button
          key={text}
          type="button"
          disabled={disabled}
          onClick={() => onPick(text)}
          className="rounded-full bg-surface px-4 py-2 text-left text-sm transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
        >
          {text}
        </button>
      ))}
    </div>
  );
}

const AssistantMessage = memo(function AssistantMessage({
  conversationId,
  message,
  busy,
  activeTools,
  canRegenerate,
  onRegenerate,
  onYes,
  onBranch,
}: {
  conversationId?: string;
  message: Message;
  busy: boolean;
  activeTools: ActiveTool[];
  canRegenerate: boolean;
  onRegenerate: () => void;
  onYes?: () => void;
  onBranch: (messageId: string) => void;
}) {
  const pending =
    message.id === 'assistant-pending' ||
    message.id === 'assistant-regenerating';

  const liveSteps: DisplayStep[] = pending
    ? activeTools.map((tool) => ({
        key: tool.id,
        name: tool.name,
        status: tool.status,
        input: tool.input ?? '',
      }))
    : [];

  const savedSteps: DisplayStep[] = !pending
    ? (message.toolSteps ?? []).map((step, index) => ({
        key: `${step.name}-${index}`,
        name: step.name,
        status: 'finished',
        input: step.input,
      }))
    : [];

  const legacyTools =
    !pending && savedSteps.length === 0 ? message.toolsUsed ?? [] : [];

  const thinking =
    pending &&
    busy &&
    !message.content &&
    !liveSteps.some((tool) => tool.status === 'started');

  return (
    <article data-message-id={message.id} className="print-assistant-message">
      {liveSteps.length > 0 && (
        <div className="print:hidden">
          <ToolStepsPanel steps={liveSteps} />
        </div>
      )}

      {savedSteps.length > 0 && (
        <div className="print:hidden">
          <ToolStepsPanel steps={savedSteps} />
        </div>
      )}

      {legacyTools.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2 print:hidden">
          {legacyTools.map((name) => (
            <ToolBadge key={name} name={name} />
          ))}
        </div>
      )}

      {thinking && (
        <div className="mb-4 flex flex-wrap gap-2">
          <StatusChip active>Thinking…</StatusChip>
        </div>
      )}

      {message.content && (
        <div className="markdown-content leading-8">
          <ReactMarkdown
            rehypePlugins={[rehypeHighlight]}
            components={{
              pre: ({ children }) => (
                <MarkdownCodeBlock>{children}</MarkdownCodeBlock>
              ),
              img: () => null,
              a: ({ href, children }) =>
                message.sources?.some(
                  (source) => typeof source.snippet === 'string',
                ) &&
                !message.sources.some((source) => source.url === href) ? (
                  <>{children}</>
                ) : (
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {children}
                  </a>
                ),
            }}
          >
            {message.content}
          </ReactMarkdown>
        </div>
      )}

      {message.sources && message.sources.length > 0 && (
        <nav aria-label="Sources" className="mt-4">
          <h2 className="text-sm font-medium text-muted">
            {message.sources.some(
              (source) => typeof source.snippet === 'string',
            )
              ? 'Sources'
              : 'Sources:'}
          </h2>

          <ol className="mt-2 space-y-2">
            {message.sources.map((source, index) => (
              <li key={source.url} className="text-sm leading-6">
                <a
                  href={source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {typeof source.snippet === 'string'
                    ? `[${index + 1}] `
                    : ''}
                  {source.title}
                </a>

                {source.snippet && (
                  <span className="line-clamp-2 text-muted">
                    {source.snippet}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </nav>
      )}

      {onYes && (
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            disabled={busy}
            onClick={onYes}
            className="inline-flex items-center gap-2 rounded-full bg-surface px-5 py-2.5 text-sm transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
          >
            <Icon name="reply" className="size-4 text-muted" />
            Yes
          </button>
        </div>
      )}

      {!pending && message.content && (
        <div className="mt-2 flex flex-wrap items-center gap-3 print:hidden">
          <CopyButton text={message.content} />

          {conversationId && isPersistedMessageId(message.id) && (
            <TranslateMenu
              key={`${message.id}:${message.content}`}
              conversationId={conversationId}
              messageId={message.id}
              translations={message.translations}
            />
          )}

          {!busy && !message.stopped && isPersistedMessageId(message.id) && (
            <IconButton
              label="Branch from this message"
              onClick={() => onBranch(message.id)}
              className="mt-2 size-9"
            >
              <Icon name="git-branch" />
            </IconButton>
          )}

          {message.usage && (
            <span className="text-xs text-muted">
              {message.usage.isEstimated ? '~' : ''}
              {message.usage.inputTokens} in · {message.usage.outputTokens} out
              {message.usage.isEstimated ? ' (est.)' : ''}
            </span>
          )}

          {canRegenerate && (
            <IconButton
              label="Regenerate answer"
              onClick={onRegenerate}
              className="size-9"
            >
              <Icon name="refresh" className="size-[18px]" />
            </IconButton>
          )}
        </div>
      )}
    </article>
  );
});

function Spinner({ label }: { label?: string }) {
  const className =
    'inline-block size-3.5 shrink-0 rounded-full border-2 border-current border-t-transparent text-accent motion-safe:animate-spin';

  if (label) {
    return <span role="status" aria-label={label} className={className} />;
  }

  return <span aria-hidden="true" className={className} />;
}

function ToolStepsPanel({ steps }: { steps: DisplayStep[] }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const running = steps.some((step) => step.status === 'started');
  const noun = steps.length === 1 ? 'tool' : 'tools';

  return (
    <div className="mb-4">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={`-ml-2 inline-flex items-center gap-1.5 rounded-full px-2 py-1.5 text-left text-sm font-medium transition-colors duration-200 hover:bg-hover/60 hover:text-text ${
          open ? 'text-text' : 'text-muted'
        }`}
      >
        {running ? (
          <Spinner />
        ) : (
          <Icon name="sparkles" className="size-3.5 text-accent" />
        )}

        <span>
          {running ? `Using ${steps.length} ${noun}` : `Used ${steps.length} ${noun}`}
        </span>

        <Icon
          name="chevron-down"
          className={`size-3.5 text-muted transition-transform duration-300 ease-out ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <ol
          id={panelId}
          className="tool-steps-panel ml-[7px] mt-1 space-y-2.5 border-l border-hover pb-1 pl-4 pr-1"
        >
          {steps.map((step) => (
            <li key={step.key} className="relative">
              {step.status === 'started' ? (
                <span className="absolute -left-6 top-1 flex size-4 items-center justify-center bg-background">
                  <Spinner label={`${toolLabel(step.name)} running`} />
                </span>
              ) : (
                <span
                  aria-hidden="true"
                  className="absolute -left-5 top-2 size-2 rounded-full bg-accent ring-4 ring-background"
                />
              )}

              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-medium leading-6 text-text">
                  {toolLabel(step.name)}
                </span>

                {step.status === 'started' && (
                  <span className="text-[11px] font-medium text-accent">
                    Running
                  </span>
                )}
              </div>

              {step.input && (
                <p className="mt-0.5 break-words font-mono text-[11px] leading-5 text-muted">
                  {step.input}
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function CopyButton({
  text,
  disabled = false,
  label = 'Copy message',
  showLabel = false,
  className = '-ml-2.5 mt-2 size-9',
}: {
  text: string | (() => string);
  disabled?: boolean;
  label?: string;
  showLabel?: boolean;
  className?: string;
}) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const resetTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => window.clearTimeout(resetTimer.current);
  }, []);

  async function copy() {
    window.clearTimeout(resetTimer.current);
    setStatus('idle');

    try {
      await navigator.clipboard.writeText(
        typeof text === 'function' ? text() : text,
      );

      setStatus('copied');

      resetTimer.current = window.setTimeout(() => {
        setStatus('idle');
      }, 2000);
    } catch {
      setStatus('error');
    }
  }

  return (
    <div className="mt-2 flex items-center gap-2">
      <IconButton
        label={status === 'copied' ? 'Copied' : label}
        onClick={() => void copy()}
        disabled={disabled}
        className={className}
      >
        <span className={showLabel ? 'flex items-center gap-2' : undefined}>
          <Icon
            name={status === 'copied' ? 'check' : 'copy'}
            className="size-[18px]"
          />
          {showLabel && (
            <span>{status === 'copied' ? 'Copied' : label}</span>
          )}
        </span>
      </IconButton>

      {status === 'error' && (
        <span role="alert" className="text-sm text-danger">
          Could not copy. Please try again.
        </span>
      )}
    </div>
  );
}
