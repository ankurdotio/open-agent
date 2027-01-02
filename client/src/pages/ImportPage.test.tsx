import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importConversation } from '../api/import.ts';
import { parseChatGptExport } from '../utils/parseChatGptExport.ts';
import { ImportPage } from './ImportPage.tsx';

vi.mock('../api/import.ts', () => ({ importConversation: vi.fn() }));

class TestWorker {
  onmessage: ((event: MessageEvent<{ success: boolean; conversations?: ReturnType<typeof parseChatGptExport>; message?: string }>) => void) | null = null;
  onerror: (() => void) | null = null;

  addEventListener(type: string, listener: EventListener): void {
    if (type === 'message') {
      this.onmessage = listener as (event: MessageEvent<{ success: boolean; conversations?: ReturnType<typeof parseChatGptExport>; message?: string }>) => void;
    } else if (type === 'error') {
      this.onerror = listener as () => void;
    }
  }

  postMessage(file: File): void {
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      try {
        this.onmessage?.({
          data: { success: true, conversations: parseChatGptExport(String(reader.result)) },
        } as MessageEvent<{ success: boolean; conversations?: ReturnType<typeof parseChatGptExport>; message?: string }>);
      } catch (error) {
        this.onmessage?.({
          data: {
            success: false,
            message: error instanceof Error ? error.message : 'Unable to parse export',
          },
        } as MessageEvent<{ success: boolean; conversations?: ReturnType<typeof parseChatGptExport>; message?: string }>);
      }
    });
    reader.readAsText(file);
  }

  terminate(): void {}
}

function exportFile(count = 3) {
  return new File(
    [
      JSON.stringify(
        Array.from({ length: count }, (_, index) => {
          const id = ['first', 'middle', 'last'][index] ?? `chat-${index}`;
          return {
            id,
            title: `${id} chat`,
            current_node: 'message',
            mapping: {
              message: {
                parent: null,
                message: {
                  author: { role: 'user' },
                  content: { content_type: 'text', parts: [`Message ${id}`] },
                },
              },
            },
          };
        }),
      ),
    ],
    'conversations.json',
    { type: 'application/json' },
  );
}

describe('ImportPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('Worker', TestWorker);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('does not upload before Import and continues after an individual chat fails', async () => {
    const importMock = vi.mocked(importConversation);
    importMock
      .mockResolvedValueOnce({ conversation: { id: 'one', title: 'first chat' }, alreadyImported: false })
      .mockRejectedValueOnce(new Error('Server rejected this chat'))
      .mockResolvedValueOnce({ conversation: { id: 'three', title: 'last chat' }, alreadyImported: false });
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ImportPage />
      </MemoryRouter>,
    );

    await user.upload(screen.getByLabelText('ChatGPT conversations.json'), exportFile());
    await screen.findByText(/3 conversations found/);
    const checks = screen.getAllByRole('checkbox');
    for (const checkbox of checks) await user.click(checkbox);
    expect(importMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Import 3 chats' }));

    await screen.findByText('Failed: Server rejected this chat');
    await waitFor(() => expect(importMock).toHaveBeenCalledTimes(3));
    expect(importMock.mock.calls.map(([conversation]) => conversation.id)).toEqual(['first', 'middle', 'last']);
    expect(screen.getAllByText('Imported')).toHaveLength(2);
  });

  it('limits selection to 50 conversations', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ImportPage />
      </MemoryRouter>,
    );

    await user.upload(screen.getByLabelText('ChatGPT conversations.json'), exportFile(51));
    await screen.findByText(/51 conversations found/);
    const checkboxes = screen.getAllByRole('checkbox');
    for (const checkbox of checkboxes.slice(0, 50)) fireEvent.click(checkbox);

    expect(checkboxes[49]).toBeChecked();
    expect(checkboxes[50]).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Import 50 chats' })).toBeEnabled();
  });

  it('rejects files over 100 MB without reading them', async () => {
    const file = new File(['{}'], 'large.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: 100 * 1024 * 1024 + 1 });
    const readFile = vi.spyOn(FileReader.prototype, 'readAsText');
    render(
      <MemoryRouter>
        <ImportPage />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText('ChatGPT conversations.json'), { target: { files: [file] } });

    expect(await screen.findByRole('alert')).toHaveTextContent(/over 100 MB/);
    expect(readFile).not.toHaveBeenCalled();
    expect(importConversation).not.toHaveBeenCalled();
  });
});
