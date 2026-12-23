import { useId, useRef, useState } from 'react';
import type { ActiveTool, Message } from '../api/chats.ts';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';
import { StatusChip, ToolBadge, toolLabel } from './ToolBadge.tsx';
import { AvailableTools } from './AvailableTools.tsx';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import type { ReactNode } from 'react';
type Props = { messages: Message[]; busy: boolean; activeTools: ActiveTool[]; onSuggestion: (text: string) => void };
type DisplayStep = { key: string; name: string; status: 'started' | 'finished'; input: string };

const suggestions = [
  'What time is it in Tokyo right now?',
  'What is 18% of 2,450?',
  'Help me plan a calm, focused workday',
  'Explain a tricky idea in simple words',
];

export function MessageList({ messages, busy, activeTools, onSuggestion }: Props) {
  if (messages.length === 0) {
    return (
      <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center py-12 text-center has-[details[open]]:justify-start">
        <h1 className="font-display text-4xl leading-tight sm:text-5xl">What would you like to explore?</h1>
        <p className="mt-4 text-muted">Ask a question, work through an idea, or get help with a task.</p>
        <div className="mt-10 flex flex-wrap justify-center gap-3">
          {suggestions.map((text) => (
            <button key={text} type="button" onClick={() => onSuggestion(text)}
              className="rounded-full bg-surface px-5 py-2.5 text-sm transition-colors hover:bg-hover">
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
        <article key={message.id}
          className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-card bg-accent px-5 py-3.5 leading-7 text-accent-text">
          {message.content}
        </article>
      ) : (
        <AssistantMessage key={message.id} message={message} busy={busy} activeTools={activeTools} />
      ))}
    </div>
  );
}

function AssistantMessage({ message, busy, activeTools }: { message: Message; busy: boolean; activeTools: ActiveTool[] }) {
  const pending = message.id === 'assistant-pending';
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
  const legacyTools = !pending && savedSteps.length === 0 ? message.toolsUsed ?? [] : [];
  const thinking = pending && busy && !message.content && !liveSteps.some((tool) => tool.status === 'started');
  return (
    <article>
      {liveSteps.length > 0 && <ToolStepsPanel steps={liveSteps} />}
      {savedSteps.length > 0 && <ToolStepsPanel steps={savedSteps} />}
      {legacyTools.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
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

function Spinner({ label }: { label?: string }) {
  const className = 'inline-block size-3.5 shrink-0 rounded-full border-2 border-current border-t-transparent text-accent motion-safe:animate-spin';
  if (label) return <span role="status" aria-label={label} className={className} />;
  return <span aria-hidden="true" className={className} />;
}

function ToolStepsPanel({ steps }: { steps: DisplayStep[] }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const running = steps.some((step) => step.status === 'started');
  const noun = steps.length === 1 ? 'tool' : 'tools';
  return (
    <div
      className={`mb-4 overflow-hidden rounded-card border transition-colors duration-200 ${
        open
          ? 'border-hover bg-surface'
          : 'border-transparent bg-transparent hover:border-hover hover:bg-surface/60'
      }`}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className="group flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm font-medium text-muted transition-colors hover:text-text"
      >
        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft">
          {running ? <Spinner /> : <Icon name="check" className="size-3.5 text-accent" />}
        </span>
        <span>{running ? `Using ${steps.length} ${noun}` : `Used ${steps.length} ${noun}`}</span>
        <span
          aria-hidden="true"
          className="ml-auto flex items-center gap-1 text-xs font-medium text-muted transition-colors group-hover:text-text"
        >
          {open ? 'Hide' : 'Show'}
          <Icon
            name="chevron-down"
            className={`size-4 transition-transform duration-300 ease-out ${open ? 'rotate-180' : ''}`}
          />
        </span>
      </button>
      {open && (
        <ol id={panelId} className="tool-steps-panel space-y-1 border-t border-hover px-2 pb-2 pt-2">
          {steps.map((step, index) => (
            <li
              key={step.key}
              className="flex items-start gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-hover/50"
            >
              <span
                aria-hidden={step.status === 'started' ? undefined : true}
                className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-field text-[11px] font-medium text-muted"
              >
                {step.status === 'started' ? (
                  <Spinner label={`${toolLabel(step.name)} running`} />
                ) : (
                  index + 1
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-text">{toolLabel(step.name)}</span>
                  {step.status === 'started' && (
                    <span className="text-[11px] font-medium text-accent">Running</span>
                  )}
                </span>
                {step.input && (
                  <code className="mt-1 inline-block max-w-full break-words rounded-md bg-field px-2 py-0.5 font-mono text-[11px] leading-5 text-muted">
                    {step.input}
                  </code>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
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
