import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import type { ChatAttachment } from '../api/chats.ts';
import { listPrompts, type SavedPrompt } from '../api/prompts.ts';
import type { SpeechRecognitionStatus } from '../hooks/useSpeechRecognition.ts';
import { fillPromptTemplate, promptBlanks } from '../utils/promptTemplate.ts';
import { Icon } from './Icon.tsx';
import { buildQuotedMessage, MAX_MESSAGE_LENGTH } from '../utils/quoteMessage.ts';
import { PromptMenu } from './PromptMenu.tsx';

type VoiceControl = {
  supported: boolean;
  status: SpeechRecognitionStatus;
  start: () => void;
  stop: () => void;
  abortedByCallerRef?: { readonly current: boolean };
};



type Props = {
  value: string;
  busy: boolean;
  streaming?: boolean;
  sendBlocked?: boolean;
  attachment?: ChatAttachment;
  attachmentResetKey?: string;
  quote?: string | null;
  inputRef?: Ref<HTMLTextAreaElement>;
  voice?: VoiceControl;
  controls?: ReactNode;
  onChange: (value: string) => void;
  onAttachmentChange?: (attachment: ChatAttachment | undefined) => void;
  onRemoveQuote?: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onStop?: () => void;
  /** Saved prompts for the slash menu. Loaded from the API when not supplied. */
  savedPrompts?: readonly SavedPrompt[];
};

const MAX_ATTACHMENT_JSON_BYTES = 64 * 1024;

const LISTENING_BARS = [
  { height: 'h-3', delay: '0ms' },
  { height: 'h-5', delay: '150ms' },
  { height: 'h-4', delay: '300ms' },
  { height: 'h-5', delay: '450ms' },
  { height: 'h-2.5', delay: '600ms' },
] as const;

export function MessageInput({
  value,
  busy,
  streaming = false,
  sendBlocked,
  attachment,
  attachmentResetKey,
  quote,
  inputRef,
  voice,
  controls,
  onChange,
  onAttachmentChange,
  onRemoveQuote,
  onSubmit,
  onStop,
  savedPrompts,
}: Props) {
  const counterId = useId();
  const trimmedValue = value.trim();
  const hasText = trimmedValue.length > 0;
  const length = Array.from(buildQuotedMessage(quote ?? '', trimmedValue)).length;
  const showCounter = length >= 3_500;
  const excess = length - MAX_MESSAGE_LENGTH;
  const overLimit = excess > 0;
  const overLimitMessage = quote
    ? 'Quote and message exceed the character limit.'
    : 'Message exceeds the character limit.';
  const announcement = useRef<HTMLSpanElement>(null);
  const wasOverLimit = useRef(overLimit);
  const fileInput = useRef<HTMLInputElement>(null);
  const [attachmentError, setAttachmentError] = useState('');
  const attachmentReadId = useRef(0);

  // Keep the live region quiet while the visible count changes within the same range.
  useEffect(() => {
    if (wasOverLimit.current === overLimit || !announcement.current) return;
    wasOverLimit.current = overLimit;
    announcement.current.textContent = overLimit
      ? overLimitMessage
      : 'Message is back within the character limit.';
  }, [overLimit, overLimitMessage]);
  const promptMenuId = useId();
  const [loadedPrompts, setLoadedPrompts] = useState<readonly SavedPrompt[] | null>(null);
  const [promptsLoading, setPromptsLoading] = useState(false);
  const [promptsError, setPromptsError] = useState('');
  const [activePromptIndex, setActivePromptIndex] = useState(0);
  const [dismissedPromptValue, setDismissedPromptValue] = useState<string | null>(null);
  const [blankPrompt, setBlankPrompt] = useState<SavedPrompt | null>(null);
  const [blankValues, setBlankValues] = useState<Record<string, string>>({});
  const firstBlankRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (quote) textareaRef.current?.focus();
  }, [quote]);

  useLayoutEffect(() => () => {
    attachmentReadId.current += 1;
  }, []);

  useLayoutEffect(() => {
    attachmentReadId.current += 1;
    setAttachmentError('');
    if (fileInput.current) fileInput.current.value = '';
  }, [attachmentResetKey]);

  useEffect(() => {
    if (!attachment && fileInput.current) fileInput.current.value = '';
  }, [attachment]);

  const voiceStatus = voice?.status ?? 'idle';
  const isListening = voiceStatus === 'listening';
  const isProcessing = voiceStatus === 'processing';
  const isVoiceActive = voiceStatus !== 'idle';
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const micButtonRef = useRef<HTMLButtonElement | null>(null);
  const prevStatusRef = useRef<SpeechRecognitionStatus>(voiceStatus);

  function setTextareaRef(node: HTMLTextAreaElement | null) {
    textareaRef.current = node;
    if (typeof inputRef === 'function') {
      inputRef(node);
    } else if (inputRef) {
      inputRef.current = node;
    }
  }

  useEffect(() => {
    const prevStatus = prevStatusRef.current;
    prevStatusRef.current = voiceStatus;

    if (prevStatus === 'idle' || voiceStatus !== 'idle') return;
    if (voice?.abortedByCallerRef?.current) return;

    const active = document.activeElement;
    const textarea = textareaRef.current;
    const canRestoreFocus =
      active === null || active === document.body || active === micButtonRef.current || active === textarea;
    if (!canRestoreFocus || !textarea) return;

    const len = textarea.value.length;
    textarea.focus();
    textarea.setSelectionRange(len, len);
  }, [voiceStatus, voice]);

  useEffect(() => {
    if (!attachment && fileInput.current) fileInput.current.value = '';
  }, [attachment]);

  // The slash menu only opens when the whole message is a slash command being
  // typed, so a slash later in the text never opens it.
  const slashQuery = /^\/([a-z0-9-]*)$/.exec(value)?.[1];
  const promptMenuOpen =
    slashQuery !== undefined && !isVoiceActive && !blankPrompt && dismissedPromptValue !== value;
  const availablePrompts = savedPrompts ?? loadedPrompts ?? [];
  const filteredPrompts =
    slashQuery === undefined ? [] : availablePrompts.filter((prompt) => prompt.name.includes(slashQuery));
  const activePrompt = filteredPrompts[activePromptIndex];

  useEffect(() => {
    setActivePromptIndex(0);
  }, [slashQuery]);

  useEffect(() => {
    if (activePromptIndex >= filteredPrompts.length && filteredPrompts.length > 0) {
      setActivePromptIndex(filteredPrompts.length - 1);
    }
  }, [activePromptIndex, filteredPrompts.length]);

  useEffect(() => {
    if (blankPrompt) firstBlankRef.current?.focus();
  }, [blankPrompt]);

  function loadSavedPrompts() {
    if (savedPrompts || promptsLoading) return;
    // Keep showing the cached list while refreshing, so a prompt created in
    // another tab appears next time the menu opens without a loading flash.
    if (!loadedPrompts) setPromptsLoading(true);
    setPromptsError('');
    listPrompts()
      .then((prompts) => setLoadedPrompts(prompts))
      .catch(() => {
        if (!loadedPrompts) setPromptsError('Could not load saved prompts.');
      })
      .finally(() => setPromptsLoading(false));
  }

  const wasPromptMenuOpen = useRef(false);
  useEffect(() => {
    if (promptMenuOpen && !wasPromptMenuOpen.current) loadSavedPrompts();
    wasPromptMenuOpen.current = promptMenuOpen;
  });

  function insertPromptText(text: string) {
    onChange(text);
    setBlankPrompt(null);
    setBlankValues({});
    setDismissedPromptValue(null);
    const textarea = textareaRef.current;
    if (textarea) {
      textarea.focus();
      // The value updates on the next render, so place the caret after it.
      requestAnimationFrame(() => textarea.setSelectionRange(text.length, text.length));
    }
  }

  function selectPrompt(prompt: SavedPrompt) {
    const blanks = promptBlanks(prompt.text);
    if (blanks.length === 0) {
      insertPromptText(prompt.text);
      return;
    }
    setBlankValues(Object.fromEntries(blanks.map((blank) => [blank, ''])));
    setBlankPrompt(prompt);
  }

  function submitBlanks(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!blankPrompt) return;
    insertPromptText(fillPromptTemplate(blankPrompt.text, blankValues));
  }

  function cancelBlanks() {
    setBlankPrompt(null);
    setBlankValues({});
    textareaRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Some browsers report the composition key as 229 at the IME boundary.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (promptMenuOpen) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (filteredPrompts.length > 0) {
          const step = event.key === 'ArrowDown' ? 1 : -1;
          setActivePromptIndex(
            (current) => (current + step + filteredPrompts.length) % filteredPrompts.length,
          );
        }
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setDismissedPromptValue(value);
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey) {
        // While the menu is open Enter inserts, it never sends the message.
        event.preventDefault();
        if (activePrompt) selectPrompt(activePrompt);
        return;
      }
      if (event.key === 'Tab' && activePrompt) {
        event.preventDefault();
        selectPrompt(activePrompt);
        return;
      }
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (voiceStatus === 'listening') {
        voice?.stop();
      } else if (isProcessing || overLimit) {
        return;
      } else {
        event.currentTarget.form?.requestSubmit();
      }
    }
  }

  function handleMicClick() {
    if (isListening) {
      voice?.stop();
    } else {
      voice?.start();
      textareaRef.current?.focus();
    }
  }

  function handleStopClick() {
    attachmentReadId.current += 1;
    if (fileInput.current) fileInput.current.value = '';
    onStop?.();
    textareaRef.current?.focus();
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    const readId = ++attachmentReadId.current;
    setAttachmentError('');

    if (!/\.txt$/i.test(file.name)) {
      setAttachmentError('Only plain text (.txt) files are supported');
      onAttachmentChange?.(undefined);
      input.value = '';
      return;
    }

    if (file.size > MAX_ATTACHMENT_JSON_BYTES) {
      setAttachmentError('Attachment text must be no larger than 64 KB when JSON-encoded');
      onAttachmentChange?.(undefined);
      input.value = '';
      return;
    }

    let text: string;
    try {
      text = await file.text();
    } catch {
      if (readId !== attachmentReadId.current) return;
      setAttachmentError('Unable to read the attached text file');
      onAttachmentChange?.(undefined);
      input.value = '';
      return;
    }
    if (readId !== attachmentReadId.current) return;
    if (text.length === 0) {
      setAttachmentError('Attachment text must not be empty');
      onAttachmentChange?.(undefined);
      input.value = '';
      return;
    }
    if (new TextEncoder().encode(JSON.stringify(text)).byteLength > MAX_ATTACHMENT_JSON_BYTES) {
      setAttachmentError('Attachment text must be no larger than 64 KB when JSON-encoded');
      onAttachmentChange?.(undefined);
      input.value = '';
      return;
    }
    if (text.includes('\u0000')) {
      setAttachmentError('Attachment text must not contain a NUL character');
      onAttachmentChange?.(undefined);
      input.value = '';
      return;
    }

    onAttachmentChange?.({ name: file.name, text });
  }

  function removeAttachment() {
    setAttachmentError('');
    onAttachmentChange?.(undefined);
  }

  return (
    <>
      {quote && (
        <div className="mx-auto mb-2 flex max-w-3xl items-start gap-2 rounded-lg bg-field p-3">
          <p className="line-clamp-2 min-w-0 flex-1 overflow-hidden whitespace-pre-wrap text-sm text-muted">
            {quote}
          </p>
          <button
            type="button"
            aria-label="Remove quote"
            onClick={onRemoveQuote}
            className="shrink-0 rounded-lg px-2 py-1 text-sm text-muted hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            Remove
          </button>
        </div>
      )}
      {attachment && (
        <div className="mx-auto mb-2 max-w-3xl px-2">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-sm text-muted">{attachment.name}</span>
            <button type="button" aria-label="Remove attachment" onClick={removeAttachment}
              className="rounded-lg px-2 py-1 text-sm text-danger hover:bg-danger/10">
              Remove attachment
            </button>
          </div>
          <p className="mt-1 text-xs text-muted">
            This file is only sent with this message and isn’t saved. Follow-up questions may not be able to reference it.
          </p>
        </div>
      )}
      {attachmentError && (
        <p role="alert" className="mx-auto mb-2 max-w-3xl px-2 text-sm text-danger">{attachmentError}</p>
      )}
      {isVoiceActive && (
        <p role="status" aria-live="polite" className="mx-auto mb-2 max-w-3xl px-2 text-sm text-muted">
          {isListening ? 'Listening…' : 'Processing…'}
        </p>
      )}
      <span ref={announcement} className="sr-only" aria-live="polite" />
      {showCounter && (
        <p id={counterId} className={`mx-auto mb-2 max-w-3xl px-2 text-right text-sm ${overLimit ? 'text-danger' : 'text-muted'}`}>
          {length.toLocaleString('en-US')} / {MAX_MESSAGE_LENGTH.toLocaleString('en-US')}
          {overLimit && (quote
            ? ' · Quote and message exceed the 4,000 character limit. Shorten the message or remove the quote.'
            : ` · Remove ${excess.toLocaleString('en-US')} ${excess === 1 ? 'character' : 'characters'}.`)}
        </p>
      )}
      {promptMenuOpen && (
        <PromptMenu
          id={promptMenuId}
          prompts={filteredPrompts}
          activeIndex={activePromptIndex}
          loading={promptsLoading}
          error={promptsError}
          onSelect={selectPrompt}
          onHover={setActivePromptIndex}
          onRetry={loadSavedPrompts}
        />
      )}
      {blankPrompt && (
        <form
          onSubmit={submitBlanks}
          aria-label={`Fill in /${blankPrompt.name}`}
          className="mx-auto mb-2 max-w-3xl space-y-3 rounded-panel bg-surface px-4 py-3"
        >
          <p className="text-sm font-medium text-text">Fill in /{blankPrompt.name}</p>
          {promptBlanks(blankPrompt.text).map((blank, index) => (
            <div key={blank}>
              <label
                htmlFor={`${promptMenuId}-blank-${index}`}
                className="mb-1 block text-[13px] font-medium text-muted"
              >
                {blank}
              </label>
              <input
                id={`${promptMenuId}-blank-${index}`}
                ref={index === 0 ? firstBlankRef : undefined}
                value={blankValues[blank] ?? ''}
                onChange={(event) =>
                  setBlankValues((current) => ({ ...current, [blank]: event.target.value }))
                }
                onKeyDown={(event) => {
                  if (event.key === 'Escape') cancelBlanks();
                }}
                className="h-11 w-full rounded-card border-0 bg-field px-3 text-text outline-none"
              />
            </div>
          ))}
          <div className="flex gap-3">
            <button
              type="submit"
              className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-text hover:bg-accent-hover"
            >
              Insert prompt
            </button>
            <button
              type="button"
              onClick={cancelBlanks}
              className="rounded-full bg-field px-4 py-2 text-sm font-medium text-text hover:bg-hover"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      <form onSubmit={overLimit ? (event) => event.preventDefault() : onSubmit}
        className="relative mx-auto max-w-3xl rounded-panel border border-field bg-surface p-2 -outline-offset-2 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-accent">
        <textarea ref={setTextareaRef} aria-label="Message" value={value} readOnly={isVoiceActive}
          role={promptMenuOpen ? 'combobox' : undefined} aria-expanded={promptMenuOpen}
          aria-controls={promptMenuOpen ? promptMenuId : undefined}
          aria-autocomplete={promptMenuOpen ? 'list' : undefined}
          aria-activedescendant={
            promptMenuOpen && activePrompt ? `${promptMenuId}-option-${activePrompt.id}` : undefined
          }
          aria-describedby={showCounter ? counterId : undefined}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={handleKeyDown} rows={1} placeholder="Message QuietChat…"
          className="field-sizing-content block max-h-48 min-h-11 w-full resize-none border-0 bg-transparent px-3 py-2.5 leading-6 text-text outline-none placeholder:text-muted focus-visible:outline-none" />
        <div className="flex flex-wrap items-end justify-between gap-x-2 gap-y-1">
          {controls && <div className="relative flex flex-wrap items-center">{controls}</div>}
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <input ref={fileInput} type="file" accept=".txt" aria-label="Choose text file"
              className="hidden" onChange={(event) => void handleFileChange(event)} />
            <button type="button" aria-label="Attach file" disabled={busy || isVoiceActive}
              onClick={() => fileInput.current?.click()}
              className="grid size-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-accent/10 disabled:opacity-40">
              <Icon name="plus" />
            </button>
            {voice?.supported && isListening && (
              <div aria-hidden="true" data-testid="listening-bars"
                className="flex h-6 w-6 shrink-0 items-center justify-center gap-0.5">
                {LISTENING_BARS.map((bar, index) => (
                  <span key={index} style={{ animationDelay: bar.delay }}
                    className={`listening-bar w-0.5 rounded-full bg-danger motion-reduce:animate-none ${bar.height}`} />
                ))}
              </div>
            )}
            {voice?.supported && (
              <button
                ref={micButtonRef}
                type="button"
                aria-label={isListening ? 'Stop voice input' : isProcessing ? 'Processing voice input' : 'Start voice input'}
                aria-pressed={isListening}
                aria-busy={isProcessing}
                disabled={isProcessing}
                onClick={handleMicClick}
                className={`grid size-11 shrink-0 place-items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60 ${
                  isListening
                    ? 'bg-danger text-surface hover:opacity-90'
                    : isProcessing
                      ? 'bg-accent-soft text-accent'
                      : 'text-muted hover:bg-hover hover:text-text'
                }`}
              >
                {isProcessing ? (
                  <span aria-hidden="true"
                    className="size-4 rounded-full border-2 border-current border-t-transparent motion-safe:animate-spin" />
                ) : (
                  <Icon name={isListening ? 'square' : 'mic'} />
                )}
              </button>
            )}
            {streaming && onStop ? (
              <button
                key="stop"
                type="button"
                aria-label="Stop generating"
                onClick={handleStopClick}
                className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-accent-text transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <Icon name="square" />
              </button>
            ) : (
              <button
                key="send"
                type="submit"
                aria-label="Send message"
                disabled={busy || sendBlocked || isVoiceActive || !hasText || overLimit}
                className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-accent-text transition-colors hover:bg-accent-hover disabled:opacity-40"
              >
                <Icon name="arrow-up" />
              </button>
            )}
          </div>
        </div>
      </form>
    </>
  );
}
