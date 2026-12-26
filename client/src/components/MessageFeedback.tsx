import { useEffect, useId, useRef, useState, type SubmitEvent } from 'react';
import { useParams } from 'react-router-dom';
import { rateMessage, type Message, type MessageRating } from '../api/chats.ts';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';

const thumbClassName = 'size-9 aria-pressed:bg-accent-soft aria-pressed:text-accent';

/** The selected thumb is filled in with its text color; the other stays an outline. */
function iconClassName(selected: boolean) {
  return selected ? 'size-4.5 fill-current' : 'size-4.5';
}

/** Thumbs up and down under a finished answer; thumbs down also asks for an optional reason. */
export function MessageFeedback({ message }: { message: Message }) {
  // The chat id comes from the page URL (/chats/:chatId), the same way ChatPage reads it.
  const { chatId } = useParams();
  const reasonId = useId();
  const [rating, setRating] = useState<MessageRating>(message.rating ?? null);
  const [askReason, setAskReason] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const thumbsDownRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  // A regenerated answer arrives as a new message object with the same id, so start its feedback again.
  useEffect(() => {
    setRating(message.rating ?? null);
    setAskReason(false);
  }, [message]);

  // The box can open below the visible chat, so scroll all of it (with its buttons) into view and focus it.
  useEffect(() => {
    if (!askReason) return;
    reasonRef.current?.focus({ preventScroll: true });
    formRef.current?.scrollIntoView({ block: 'nearest' });
  }, [askReason]);

  // After Send or Skip removes the box, give focus back to the button that opened it.
  useEffect(() => {
    if (askReason || saving || !returnFocus.current) return;
    returnFocus.current = false;
    thumbsDownRef.current?.focus();
  }, [askReason, saving]);

  // Without a chat id there is nowhere to save the rating.
  if (!chatId) return null;

  /** Sends the rating to the server and shows what was saved. Returns false if saving failed. */
  const save = async (nextRating: MessageRating, nextReason?: string) => {
    setSaving(true);
    setError('');
    try {
      const saved = await rateMessage(chatId, message.id, nextRating, nextReason);
      setRating(saved.rating ?? null);
      return true;
    } catch {
      setError('Could not save your feedback. Please try again.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const choose = async (choice: 'up' | 'down') => {
    // Pressing the thumb that is already selected clears the rating.
    const nextRating = rating === choice ? null : choice;
    if (await save(nextRating)) {
      setAskReason(nextRating === 'down');
      setReason('');
    }
  };

  const closeReason = () => {
    returnFocus.current = true;
    setAskReason(false);
  };

  const sendReason = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (await save('down', reason.trim())) closeReason();
  };

  return (
    <>
      <div className="flex items-center">
        <IconButton label="Good answer" aria-pressed={rating === 'up'} disabled={saving}
          onClick={() => void choose('up')} className={thumbClassName}>
          <Icon name="thumbs-up" className={iconClassName(rating === 'up')} />
        </IconButton>
        <IconButton ref={thumbsDownRef} label="Bad answer" aria-pressed={rating === 'down'} disabled={saving}
          onClick={() => void choose('down')} className={thumbClassName}>
          <Icon name="thumbs-down" className={iconClassName(rating === 'down')} />
        </IconButton>
      </div>
      {askReason && (
        // order-last keeps the reason box on its own line below the buttons.
        <form ref={formRef} onSubmit={(event) => void sendReason(event)}
          className="order-last flex w-full scroll-mb-4 flex-col gap-2">
          <label htmlFor={reasonId} className="text-sm text-muted">What went wrong? (optional)</label>
          <textarea ref={reasonRef} id={reasonId} value={reason} onChange={(event) => setReason(event.target.value)}
            maxLength={500} rows={2} className="w-full resize-none rounded-card bg-field px-4 py-3 text-sm" />
          <div className="flex gap-2">
            <button type="submit" disabled={saving || !reason.trim()}
              className="rounded-full bg-accent px-4 py-2 text-sm text-accent-text transition-colors hover:bg-accent-hover disabled:opacity-40">
              Send
            </button>
            <button type="button" disabled={saving} onClick={closeReason}
              className="rounded-full px-4 py-2 text-sm text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-40">
              Skip
            </button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="order-last w-full text-sm text-danger">{error}</p>}
    </>
  );
}
