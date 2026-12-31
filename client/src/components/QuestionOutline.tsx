import { useEffect, useMemo, useRef, useState } from 'react';
import type { Message } from '../api/chats.ts';
import { questionTitle } from '../utils/questionTitle.ts';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';

const QUESTION_READING_LINE = 0.325;

type Props = {
  open: boolean;
  chatId?: string;
  messages: readonly Message[];
  onClose: () => void;
  onNavigate?: () => void;
};

export function QuestionOutline({ open, chatId, messages, onClose, onNavigate }: Props) {
  const questions = useMemo(
    () => messages.filter((message) => message.role === 'user'),
    [messages],
  );
  const questionIdsKey = JSON.stringify(questions.map((message) => message.id));
  const firstQuestionId = questions[0]?.id;
  const questionTitleCache = useRef(new Map<string, { content: string; title: string }>());
  const questionTitles = useMemo(() => {
    const titles = new Map<string, string>();
    const currentIds = new Set<string>();
    for (const message of questions) {
      currentIds.add(message.id);
      const cached = questionTitleCache.current.get(message.id);
      if (cached?.content === message.content) {
        titles.set(message.id, cached.title);
      } else {
        const title = questionTitle(message.content);
        questionTitleCache.current.set(message.id, { content: message.content, title });
        titles.set(message.id, title);
      }
    }
    for (const id of questionTitleCache.current.keys()) {
      if (!currentIds.has(id)) questionTitleCache.current.delete(id);
    }
    return titles;
  }, [questions]);
  const [activeId, setActiveId] = useState<string>();
  const highlightTimer = useRef<number | undefined>(undefined);
  const highlightedTarget = useRef<HTMLElement | undefined>(undefined);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const messageElementsRef = useRef(new Map<string, HTMLElement>());
  const preserveHighlightOnCloseRef = useRef(false);
  const previousChatIdRef = useRef(chatId);

  useEffect(() => {
    if (previousChatIdRef.current !== chatId) {
      previousChatIdRef.current = chatId;
      preserveHighlightOnCloseRef.current = false;
      clearHighlight();
    }

    if (!open) {
      if (preserveHighlightOnCloseRef.current) {
        preserveHighlightOnCloseRef.current = false;
      } else {
        clearHighlight();
      }
      return;
    }

    const mobile = typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 767px)').matches;
    if (mobile) closeButtonRef.current?.focus();
  }, [open, chatId]);

  function clearHighlight() {
    if (highlightTimer.current !== undefined) {
      window.clearTimeout(highlightTimer.current);
      highlightTimer.current = undefined;
    }
    highlightedTarget.current?.classList.remove('question-highlight');
    highlightedTarget.current = undefined;
  }

  useEffect(() => {
    if (!open) return;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      const mobile = typeof window.matchMedia === 'function'
        && window.matchMedia('(max-width: 767px)').matches;
      if (event.key === 'Tab' && mobile && panelRef.current) {
        const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ));
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) {
      setActiveId(firstQuestionId);
      return;
    }

    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]');
    const userMessages = Array.from((root ?? document).querySelectorAll<HTMLElement>('[data-user-message="true"]'));
    messageElementsRef.current.clear();
    userMessages.forEach((message) => {
      const id = message.dataset.messageId;
      if (id) messageElementsRef.current.set(id, message);
    });
    let callbacksActive = true;
    let scheduledFrame: number | undefined;

    function updateActiveQuestion() {
      if (!callbacksActive) return;
      let visibleId: string | undefined;
      let highestRatio = 0;
      const rootBounds = root?.getBoundingClientRect();
      if (root && rootBounds) {
        const regionTop = rootBounds.top + root.clientTop + root.clientHeight * 0.1;
        const regionBottom = rootBounds.top + root.clientTop + root.clientHeight * 0.55;
        for (const [id, message] of messageElementsRef.current) {
          if (!message.isConnected || message.dataset.messageId !== id || !root.contains(message)) continue;
          const bounds = message.getBoundingClientRect();
          const intersectionHeight = Math.max(0, Math.min(bounds.bottom, regionBottom) - Math.max(bounds.top, regionTop));
          const ratio = bounds.height > 0 ? intersectionHeight / bounds.height : 0;
          if (ratio > highestRatio) {
            highestRatio = ratio;
            visibleId = id;
          }
        }
      }
      const currentMessages = Array.from(messageElementsRef.current.values());
      setActiveId(visibleId ?? questionAtReadingPosition(root, currentMessages));
    }

    function scheduleActiveQuestionUpdate() {
      if (!callbacksActive) return;
      if (scheduledFrame !== undefined) return;
      scheduledFrame = window.requestAnimationFrame(() => {
        scheduledFrame = undefined;
        updateActiveQuestion();
      });
    }

    const intersectionObserver = typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver(() => {
        if (scheduledFrame === undefined) updateActiveQuestion();
      }, { root, rootMargin: '0px', threshold: 0 });
    const resizeObserver = typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver(scheduleActiveQuestionUpdate);

    if (intersectionObserver) {
      userMessages.forEach((message) => intersectionObserver.observe(message));
    }
    if (root && resizeObserver) {
      resizeObserver.observe(root);
      Array.from(root.children).forEach((child) => resizeObserver.observe(child));
      userMessages.forEach((message) => resizeObserver.observe(message));
    }
    root?.addEventListener('scroll', scheduleActiveQuestionUpdate, { passive: true });
    updateActiveQuestion();
    return () => {
      callbacksActive = false;
      root?.removeEventListener('scroll', scheduleActiveQuestionUpdate);
      if (scheduledFrame !== undefined) window.cancelAnimationFrame(scheduledFrame);
      messageElementsRef.current.clear();
      intersectionObserver?.disconnect();
      resizeObserver?.disconnect();
    };
  }, [open, chatId, questionIdsKey, firstQuestionId]);

  useEffect(() => () => {
    clearHighlight();
  }, []);

  if (!open) return null;

  function selectQuestion(messageId: string) {
    const root = document.querySelector<HTMLElement>('[data-chat-scroll-container="true"]');
    let target = messageElementsRef.current.get(messageId);
    if (!target?.isConnected || target.dataset.messageId !== messageId || !root?.contains(target)) {
      target = Array.from(
        (root ?? document).querySelectorAll<HTMLElement>('[data-user-message="true"][data-message-id]'),
      ).find((element) => element.dataset.messageId === messageId);
      if (!target) return;
      messageElementsRef.current.set(messageId, target);
    }

    onNavigate?.();
    const reduceMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
    target.focus({ preventScroll: true });
    clearHighlight();
    highlightedTarget.current = target;
    target.classList.add('question-highlight');
    setActiveId(messageId);

    highlightTimer.current = window.setTimeout(() => {
      target.classList.remove('question-highlight');
      highlightedTarget.current = undefined;
      highlightTimer.current = undefined;
    }, 1800);

    const mobile = typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 767px)').matches;
    if (mobile) {
      preserveHighlightOnCloseRef.current = true;
      onClose();
    }
  }

  return (
    <>
      <button type="button" tabIndex={-1} aria-label="Close questions" onClick={onClose}
        className="fixed inset-0 z-30 bg-overlay md:hidden" />
      <aside ref={panelRef} role="dialog" aria-label="Questions"
        aria-modal={typeof window.matchMedia === 'function'
          && window.matchMedia('(max-width: 767px)').matches ? 'true' : undefined}
        className="fixed inset-y-0 right-0 z-40 flex w-80 max-w-[85vw] flex-col border-l border-hover bg-surface p-4 shadow-lg md:absolute md:inset-y-auto md:left-auto md:top-14 md:mt-2 md:max-h-[70vh] md:w-96 md:rounded-panel md:border">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">Questions</h2>
          <IconButton ref={closeButtonRef} label="Close questions" onClick={onClose}><Icon name="x" /></IconButton>
        </div>
        <nav aria-label="Chat questions" className="min-h-0 overflow-y-auto">
          <ol className="space-y-1">
            {questions.map((message) => (
              <li key={message.id}>
                <button type="button"
                  onClick={() => selectQuestion(message.id)}
                  aria-current={activeId === message.id ? 'true' : undefined}
                  className={`w-full truncate rounded-card px-3 py-2.5 text-left text-sm transition-colors ${activeId === message.id ? 'bg-accent-soft font-medium text-text' : 'text-muted hover:bg-hover hover:text-text'}`}>
                  {questionTitles.get(message.id) ?? ''}
                </button>
              </li>
            ))}
          </ol>
        </nav>
      </aside>
    </>
  );
}

function questionAtReadingPosition(root: HTMLElement | null, userMessages: HTMLElement[]): string | undefined {
  if (userMessages.length === 0) return undefined;
  if (!root) return userMessages[0].dataset.messageId;

  const rootBounds = root.getBoundingClientRect();
  const readingLine = rootBounds.top + root.clientTop + root.clientHeight * QUESTION_READING_LINE;
  let nearestQuestionId = userMessages[0].dataset.messageId;

  for (const message of userMessages) {
    const id = message.dataset.messageId;
    if (!id) continue;
    if (message.getBoundingClientRect().top > readingLine) break;
    nearestQuestionId = id;
  }

  return nearestQuestionId;
}
