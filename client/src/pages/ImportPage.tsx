import { useState, type ChangeEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import { importConversation } from '../api/import.ts';
import type { ImportedConversation } from '../utils/parseChatGptExport.ts';

const MAX_EXPORT_FILE_BYTES = 100 * 1024 * 1024;
const MAX_SELECTED_CONVERSATIONS = 50;

type ImportResult = { status: 'imported' | 'duplicate' | 'failed'; message?: string };

function failureMessage(error: unknown): string {
  if (error instanceof ApiError || error instanceof Error) return error.message;
  return 'Import failed. Check your connection and try again.';
}

function formatDate(value: string | null): string {
  if (!value) return 'Date unavailable';
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value));
}

type ParseWorkerResult =
  | { success: true; conversations: ImportedConversation[] }
  | { success: false; message: string };

function parseExportInWorker(file: File): Promise<ImportedConversation[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../utils/parseChatGptExport.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.addEventListener('message', (event: MessageEvent<ParseWorkerResult>) => {
      worker.terminate();
      if (event.data.success) resolve(event.data.conversations);
      else reject(new Error(event.data.message));
    });
    worker.addEventListener('error', () => {
      worker.terminate();
      reject(new Error('Unable to read or parse this export file.'));
    });
    worker.postMessage(file);
  });
}

export function ImportPage() {
  const [conversations, setConversations] = useState<ImportedConversation[] | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [results, setResults] = useState<Record<string, ImportResult>>({});
  const [fileError, setFileError] = useState('');
  const [selectionError, setSelectionError] = useState('');
  const [reading, setReading] = useState(false);
  const [importing, setImporting] = useState(false);

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;
    setConversations(null);
    setSelectedIds(new Set());
    setResults({});
    setFileError('');
    setSelectionError('');

    if (file.size > MAX_EXPORT_FILE_BYTES) {
      setFileError('This export is over 100 MB. Choose a smaller conversations.json file.');
      return;
    }

    setReading(true);
    try {
      const parsed = await parseExportInWorker(file);
      setConversations(parsed);
    } catch (error) {
      setFileError(failureMessage(error) || 'Unable to read this export file.');
    } finally {
      setReading(false);
      input.value = '';
    }
  }

  function toggleConversation(id: string) {
    setSelectionError('');
    if (selectedIds.has(id)) {
      setSelectedIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    } else if (selectedIds.size < MAX_SELECTED_CONVERSATIONS) {
      setSelectedIds((current) => new Set(current).add(id));
    } else {
      setSelectionError('Choose no more than 50 conversations at a time.');
    }
  }

  async function importSelected() {
    if (!conversations || importing) return;
    const selected = conversations.filter((conversation) => selectedIds.has(conversation.id));
    setResults({});
    setImporting(true);
    for (const conversation of selected) {
      try {
        const result = await importConversation(conversation);
        setResults((current) => ({
          ...current,
          [conversation.id]: { status: result.alreadyImported ? 'duplicate' : 'imported' },
        }));
      } catch (error) {
        setResults((current) => ({
          ...current,
          [conversation.id]: { status: 'failed', message: failureMessage(error) },
        }));
      }
    }
    setImporting(false);
  }

  const skippedMessages = conversations?.reduce((total, chat) => total + chat.skippedMessages, 0) ?? 0;
  const skippedAttachments = conversations?.reduce((total, chat) => total + chat.skippedAttachments, 0) ?? 0;

  return (
    <div className="min-h-dvh bg-background px-6 pb-16">
      <header className="mx-auto flex max-w-4xl items-center justify-between py-6">
        <Link to="/settings" className="font-medium text-accent hover:underline">
          Back to settings
        </Link>
        <Link to="/chats" className="font-medium text-accent hover:underline">
          Back to chats
        </Link>
      </header>
      <main className="mx-auto max-w-4xl space-y-6">
        <section className="space-y-3">
          <h1 className="font-display text-[32px] leading-tight">Import ChatGPT conversations</h1>
          <p className="max-w-2xl text-sm leading-6 text-muted">
            Choose the conversations.json file from your ChatGPT data export. It is read in your browser;
            nothing is sent until you select conversations and press Import.
          </p>
          <label className="block max-w-xl space-y-2 text-sm font-medium">
            <span>ChatGPT conversations.json</span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={(event) => void readFile(event)}
              disabled={reading || importing}
              className="block w-full rounded-card bg-field p-3 text-text file:mr-4 file:rounded-full file:border-0 file:bg-accent file:px-4 file:py-2 file:font-medium file:text-accent-text"
            />
          </label>
          {reading && <p role="status" className="text-sm text-muted">Reading export…</p>}
          {fileError && <p role="alert" className="text-sm text-danger">{fileError}</p>}
        </section>

        {conversations && (
          <section className="space-y-4">
            <p className="text-sm text-muted">
              {conversations.length} conversations found. {skippedMessages} system, tool, or unsupported
              messages and {skippedAttachments} images or files will be skipped.
            </p>
            {selectionError && <p role="alert" className="text-sm text-danger">{selectionError}</p>}
            <ul className="divide-y divide-hover overflow-hidden rounded-panel bg-surface">
              {conversations.map((conversation) => {
                const result = results[conversation.id];
                return (
                  <li key={conversation.id} className="flex items-start gap-4 p-4 sm:p-5">
                    <input
                      type="checkbox"
                      aria-label={`Import ${conversation.title}`}
                      checked={selectedIds.has(conversation.id)}
                      onChange={() => toggleConversation(conversation.id)}
                      disabled={importing || (!selectedIds.has(conversation.id) && selectedIds.size >= MAX_SELECTED_CONVERSATIONS)}
                      className="mt-1 size-4 accent-accent"
                    />
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate font-medium">{conversation.title}</h2>
                      <p className="mt-1 text-sm text-muted">
                        {formatDate(conversation.createdAt)} · {conversation.messages.length}{' '}
                        {conversation.messages.length === 1 ? 'message' : 'messages'}
                      </p>
                      {result && (
                        <p
                          role={result.status === 'failed' ? 'alert' : 'status'}
                          className={`mt-2 text-sm ${result.status === 'failed' ? 'text-danger' : 'text-muted'}`}
                        >
                          {result.status === 'imported'
                            ? 'Imported'
                            : result.status === 'duplicate'
                              ? 'Already imported'
                              : `Failed: ${result.message}`}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
            {conversations.length === 0 && (
              <p className="rounded-panel bg-surface p-5 text-sm text-muted">
                No conversations were found in this export.
              </p>
            )}
            <button
              type="button"
              onClick={() => void importSelected()}
              disabled={importing || selectedIds.size === 0}
              className="h-12 rounded-full bg-accent px-7 font-medium text-accent-text transition-colors hover:bg-accent-hover disabled:opacity-60"
            >
              {importing ? 'Importing…' : `Import ${selectedIds.size} ${selectedIds.size === 1 ? 'chat' : 'chats'}`}
            </button>
          </section>
        )}
      </main>
    </div>
  );
}
