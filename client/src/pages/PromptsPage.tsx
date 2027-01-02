import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import {
  MAX_PROMPT_TEXT_LENGTH,
  MAX_SAVED_PROMPTS,
  PROMPT_NAME_PATTERN,
  createPrompt,
  deletePrompt,
  listPrompts,
  updatePrompt,
  type SavedPrompt,
} from '../api/prompts.ts';
import { ThemeToggle } from '../components/ThemeToggle.tsx';

const cardClass = 'space-y-5 rounded-panel bg-surface px-7 py-8 sm:px-10';
const buttonClass =
  'h-13 rounded-full bg-accent px-6 font-medium text-accent-text transition-colors hover:bg-accent-hover disabled:opacity-60';
const quietButtonClass =
  'rounded-full bg-field px-4 py-2 text-sm font-medium text-text transition-colors hover:bg-hover disabled:opacity-60';

function errorMessage(reason: unknown): string {
  if (!(reason instanceof ApiError)) return 'Unable to connect. Please try again.';
  return reason.errors[0]?.message ?? reason.message;
}

export function PromptsPage() {
  const nameId = useId();
  const textId = useId();
  const [prompts, setPrompts] = useState<SavedPrompt[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    listPrompts()
      .then((loaded) => {
        if (!cancelled) setPrompts(loaded);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setLoadError(errorMessage(reason));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const atLimit = prompts.length >= MAX_SAVED_PROMPTS;
  const trimmedName = name.trim();
  const trimmedText = text.trim();
  const nameValid = PROMPT_NAME_PATTERN.test(trimmedName);
  const textValid = trimmedText.length >= 1 && trimmedText.length <= MAX_PROMPT_TEXT_LENGTH;

  function startEdit(prompt: SavedPrompt) {
    setEditingId(prompt.id);
    setConfirmingId(null);
    setName(prompt.name);
    setText(prompt.text);
    setFormError('');
    setSaved('');
  }

  function cancelEdit() {
    setEditingId(null);
    setName('');
    setText('');
    setFormError('');
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');
    setSaved('');
    if (!nameValid) {
      setFormError('Name must be 1–30 lowercase letters, digits or hyphens.');
      return;
    }
    if (!textValid) {
      setFormError(`Text must be 1–${MAX_PROMPT_TEXT_LENGTH.toLocaleString('en-US')} characters.`);
      return;
    }
    if (!editingId && atLimit) {
      setFormError(`You can save at most ${MAX_SAVED_PROMPTS} prompts. Delete one first.`);
      return;
    }
    setBusy(true);
    try {
      if (editingId) {
        const updated = await updatePrompt(editingId, trimmedName, trimmedText);
        setPrompts((current) =>
          current
            .map((prompt) => (prompt.id === updated.id ? updated : prompt))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
        setSaved(`Saved /${updated.name}`);
      } else {
        const created = await createPrompt(trimmedName, trimmedText);
        setPrompts((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name)));
        setSaved(`Saved /${created.name}. Type /${created.name} in the message box to use it.`);
      }
      cancelEdit();
    } catch (reason) {
      setFormError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function remove(prompt: SavedPrompt) {
    setBusy(true);
    setFormError('');
    setSaved('');
    try {
      await deletePrompt(prompt.id);
      setPrompts((current) => current.filter((item) => item.id !== prompt.id));
      setConfirmingId(null);
      if (editingId === prompt.id) cancelEdit();
      setSaved(`Deleted /${prompt.name}`);
    } catch (reason) {
      setFormError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh bg-background px-6 pb-16">
      <header className="mx-auto flex max-w-3xl items-center justify-between py-6">
        <Link to="/chats" className="font-medium text-accent hover:underline">
          Back to chats
        </Link>
        <ThemeToggle />
      </header>
      <main className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="font-display text-[32px] leading-tight">Saved prompts</h1>
          <p className="mt-2 text-muted">
            Save instructions you type often, then insert one by typing its name after a slash in the message
            box, like /review. Use blanks such as {'{{topic}}'} and you will be asked to fill them in before
            inserting.
          </p>
          <p className="mt-2 text-sm text-muted">
            {prompts.length} of {MAX_SAVED_PROMPTS} saved
          </p>
        </div>

        <form onSubmit={save} className={cardClass}>
          <h2 className="font-display text-xl">{editingId ? 'Edit prompt' : 'New prompt'}</h2>
          <div>
            <label htmlFor={nameId} className="mb-2 block text-[13px] font-medium text-muted">
              Name
            </label>
            <div className="flex items-center gap-1 rounded-card bg-field px-4">
              <span aria-hidden="true" className="text-muted">
                /
              </span>
              <input
                id={nameId}
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={30}
                autoComplete="off"
                placeholder="review"
                aria-describedby={`${nameId}-hint`}
                className="h-14 w-full border-0 bg-transparent text-text outline-none placeholder:text-muted"
              />
            </div>
            <p id={`${nameId}-hint`} className="mt-1 text-xs text-muted">
              1–30 lowercase letters, digits or hyphens.
            </p>
          </div>
          <div>
            <label htmlFor={textId} className="mb-2 block text-[13px] font-medium text-muted">
              Prompt text
            </label>
            <textarea
              id={textId}
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={MAX_PROMPT_TEXT_LENGTH}
              rows={4}
              placeholder="Review this code for bugs: {{code}}"
              className="w-full rounded-card border-0 bg-field px-4 py-3 text-text outline-none placeholder:text-muted"
            />
            <p className="mt-1 text-right text-xs text-muted">
              {trimmedText.length.toLocaleString('en-US')} / {MAX_PROMPT_TEXT_LENGTH.toLocaleString('en-US')}
            </p>
          </div>
          {formError && (
            <p role="alert" className="text-sm text-danger">
              {formError}
            </p>
          )}
          {saved && (
            <p role="status" className="text-sm text-muted">
              {saved}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button className={buttonClass} disabled={busy || (!editingId && atLimit)}>
              {editingId ? 'Save changes' : 'Save prompt'}
            </button>
            {editingId && (
              <button type="button" className={quietButtonClass} onClick={cancelEdit} disabled={busy}>
                Cancel editing
              </button>
            )}
          </div>
          {!editingId && atLimit && (
            <p className="text-sm text-muted">
              You have reached the limit of {MAX_SAVED_PROMPTS} prompts. Delete one to add another.
            </p>
          )}
        </form>

        <section className={cardClass} aria-label="Your saved prompts">
          <h2 className="font-display text-xl">Your prompts</h2>
          {loading ? (
            <p role="status" className="text-muted">
              Loading saved prompts…
            </p>
          ) : loadError ? (
            <p role="alert" className="text-sm text-danger">
              {loadError}
            </p>
          ) : prompts.length === 0 ? (
            <p className="text-muted">No saved prompts yet. Create your first one above.</p>
          ) : (
            <ul className="divide-y divide-field">
              {prompts.map((prompt) => (
                <li key={prompt.id} className="py-4 first:pt-0 last:pb-0">
                  <p className="font-medium text-text">/{prompt.name}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-muted">{prompt.text}</p>
                  {confirmingId === prompt.id ? (
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <p className="text-sm text-text">Delete /{prompt.name}?</p>
                      <button
                        type="button"
                        className="rounded-full bg-danger px-4 py-2 text-sm font-medium text-surface disabled:opacity-60"
                        disabled={busy}
                        onClick={() => void remove(prompt)}
                      >
                        Yes, delete
                      </button>
                      <button
                        type="button"
                        className={quietButtonClass}
                        disabled={busy}
                        onClick={() => setConfirmingId(null)}
                      >
                        Keep it
                      </button>
                    </div>
                  ) : (
                    <div className="mt-3 flex flex-wrap gap-3">
                      <button
                        type="button"
                        className={quietButtonClass}
                        disabled={busy}
                        onClick={() => startEdit(prompt)}
                      >
                        Edit /{prompt.name}
                      </button>
                      <button
                        type="button"
                        className={quietButtonClass}
                        disabled={busy}
                        onClick={() => setConfirmingId(prompt.id)}
                      >
                        Delete /{prompt.name}
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
