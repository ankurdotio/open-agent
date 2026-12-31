import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { getInstructions, MAX_INSTRUCTIONS_LENGTH, saveInstructions } from '../api/instructions.ts';
import type { CustomInstructions } from '../api/instructions.ts';
import { Icon } from './Icon.tsx';
import { IconButton } from './IconButton.tsx';

type Props = { onClose: () => void };

const FIELDS: { key: keyof CustomInstructions; label: string; placeholder: string }[] = [
  { key: 'about', label: 'About you', placeholder: 'e.g. I’m a computer science student in Kolkata.' },
  { key: 'style', label: 'How should QuietChat respond?', placeholder: 'e.g. Keep answers short and use examples.' },
];

/** Lets the user view and save the custom instructions added to every reply. */
export function SettingsDialog({ onClose }: Props) {
  const titleId = useId();
  const firstField = useRef<HTMLTextAreaElement>(null);
  const [values, setValues] = useState<CustomInstructions>({ about: '', style: '' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

    useEffect(() => {
    let active = true;
    getInstructions()
      .then((instructions) => {
        if (!active) return;
        setValues(instructions);
        setLoading(false);
      })
      .catch((caught: unknown) => {
        if (active) setError(caught instanceof Error ? caught.message : 'Could not load your instructions.');
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!loading) firstField.current?.focus();
  }, [loading]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  function update(key: keyof CustomInstructions, value: string) {
    setValues((current) => ({ ...current, [key]: value }));
    setSaved(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      setValues(await saveInstructions(values));
      setSaved(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save your instructions.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-30 grid place-items-center bg-overlay p-4">
      <form role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={submit}
        className="w-full max-w-lg rounded-panel bg-surface p-6 shadow-xl">
        <div className="mb-1 flex items-center justify-between gap-2">
          <h2 id={titleId} className="font-display text-2xl tracking-tight">Custom instructions</h2>
          <IconButton label="Close" onClick={onClose}>
            <Icon name="plus" className="size-5 rotate-45" />
          </IconButton>
        </div>
        <p className="mb-5 text-sm text-muted">QuietChat uses these in every chat to personalize its replies.</p>

        {FIELDS.map(({ key, label, placeholder }, index) => (
          <div key={key} className="mb-4">
            <label htmlFor={`${titleId}-${key}`} className="mb-1.5 block text-sm font-medium">{label}</label>
            <textarea id={`${titleId}-${key}`} ref={index === 0 ? firstField : undefined} rows={4}
              value={values[key]} maxLength={MAX_INSTRUCTIONS_LENGTH} disabled={loading || saving} placeholder={placeholder}
              aria-describedby={`${titleId}-${key}-count`}
              onChange={(event) => update(key, event.target.value)}
              className="w-full resize-y rounded-card bg-field px-3 py-2 text-sm placeholder:text-muted disabled:opacity-60" />
            <p id={`${titleId}-${key}-count`} className="mt-1 text-right text-xs text-muted">
              {values[key].length.toLocaleString('en-US')} / {MAX_INSTRUCTIONS_LENGTH.toLocaleString('en-US')} characters
            </p>
          </div>
        ))}

        {error && <p role="alert" className="mb-3 text-sm text-danger">{error}</p>}

        <div className="flex items-center justify-end gap-2">
          <p role="status" className="mr-auto text-sm text-muted">{saved ? 'Saved' : ''}</p>
          <button type="button" onClick={onClose} className="rounded-full px-4 py-2 text-sm text-muted hover:bg-hover">
            Close
          </button>
          <button type="submit" disabled={loading || saving}
            className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-text hover:bg-accent-hover disabled:opacity-60">
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </div>
  );
}
