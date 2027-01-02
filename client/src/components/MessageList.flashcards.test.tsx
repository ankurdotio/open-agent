import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessageList } from './MessageList.tsx';
import type { Message } from '../api/chats.ts';

const assistantMessage: Message = {
  id: '507f1f77bcf86cd799439011',
  role: 'assistant',
  content: 'A concise source answer.',
};
const userMessage: Message = {
  id: '507f1f77bcf86cd799439012',
  role: 'user',
  content: 'A question.',
};

function response(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ success: true, message: 'ok', data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function renderMessages(messages: Message[]) {
  return render(
    <MessageList
      messages={messages}
      busy={false}
      activeTools={[]}
      onSuggestion={vi.fn()}
      onBranch={vi.fn()}
      onRegenerate={vi.fn()}
    />,
  );
}

describe('MessageList flashcards action', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('offers generation for saved assistant answers, not user messages', () => {
    renderMessages([userMessage, assistantMessage]);

    expect(screen.getByRole('button', { name: 'Make flashcards' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Make flashcards' })).toHaveLength(1);
  });

  it('generates drafts, opens the editor, and saves only after confirmation', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({
        cards: [
          { front: 'What is SM-2?', back: 'A spaced repetition algorithm.' },
          { front: 'How does SM-2 adapt?', back: 'It adjusts intervals from review ratings.' },
          { front: 'What happens after a failed review?', back: 'The repetition sequence resets.' },
        ],
      }))
      .mockResolvedValueOnce(response({ cards: [] }, 201));
    vi.stubGlobal('fetch', fetchMock);
    renderMessages([assistantMessage]);

    await user.click(screen.getByRole('button', { name: 'Make flashcards' }));
    expect(await screen.findByRole('dialog', { name: 'Review generated flashcards' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string))
      .toEqual({ answer: assistantMessage.content });

    const frontFields = screen.getAllByLabelText('Front');
    await user.clear(frontFields[0]!);
    await user.type(frontFields[0]!, 'Edited question');
    expect(fetchMock).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Save flashcards' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse((fetchMock.mock.calls[1]?.[1] as RequestInit).body as string)).toEqual({
      cards: [
        { front: 'Edited question', back: 'A spaced repetition algorithm.' },
        { front: 'How does SM-2 adapt?', back: 'It adjusts intervals from review ratings.' },
        { front: 'What happens after a failed review?', back: 'The repetition sequence resets.' },
      ],
    });
    expect(await screen.findByRole('status')).toHaveTextContent('3 flashcards saved.');
  });

  it('prevents duplicate generation and reports API failures without removing the answer', async () => {
    const user = userEvent.setup();
    let resolveResponse!: (value: Response) => void;
    const fetchMock = vi.fn((_input: RequestInfo | URL, _init: RequestInit) =>
      new Promise<Response>((resolve) => { resolveResponse = resolve; }),
    );
    vi.stubGlobal('fetch', fetchMock);
    renderMessages([assistantMessage]);

    const action = screen.getByRole('button', { name: 'Make flashcards' });
    await user.click(action);
    expect(action).toBeDisabled();
    fireEventClick(action);
    expect(fetchMock).toHaveBeenCalledOnce();

    resolveResponse(new Response(JSON.stringify({
      success: false,
      message: 'Flashcard generation failed',
      error: { code: 'FLASHCARD_GENERATION_FAILED', details: [] },
    }), { status: 502, headers: { 'Content-Type': 'application/json' } }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Flashcard generation failed');
    expect(screen.getByText(assistantMessage.content)).toBeInTheDocument();
  });

  it('discards generated drafts when the editor is cancelled', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockResolvedValue(response({
      cards: [
        { front: 'Question 1', back: 'Answer 1' },
        { front: 'Question 2', back: 'Answer 2' },
        { front: 'Question 3', back: 'Answer 3' },
      ],
    }));
    vi.stubGlobal('fetch', fetchMock);
    renderMessages([assistantMessage]);

    await user.click(screen.getByRole('button', { name: 'Make flashcards' }));
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('aborts in-flight generation and discards drafts when the conversation changes', async () => {
    const user = userEvent.setup();
    let resolveResponse!: (value: Response) => void;
    const fetchMock = vi.fn((_input: RequestInfo | URL, _init: RequestInit) =>
      new Promise<Response>((resolve) => { resolveResponse = resolve; }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const view = render(
      <MessageList
        conversationId="chat-1"
        messages={[assistantMessage]}
        busy={false}
        activeTools={[]}
        onSuggestion={vi.fn()}
        onBranch={vi.fn()}
        onRegenerate={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Make flashcards' }));
    const requestSignal = (fetchMock.mock.calls[0]?.[1] as RequestInit).signal;
    view.rerender(
      <MessageList
        conversationId="chat-2"
        messages={[assistantMessage]}
        busy={false}
        activeTools={[]}
        onSuggestion={vi.fn()}
        onBranch={vi.fn()}
        onRegenerate={vi.fn()}
      />,
    );
    expect(requestSignal?.aborted).toBe(true);

    await act(async () => {
      resolveResponse(response({ cards: [
        { front: 'Question 1', back: 'Answer 1' },
        { front: 'Question 2', back: 'Answer 2' },
        { front: 'Question 3', back: 'Answer 3' },
      ] }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

function fireEventClick(element: HTMLElement) {
  element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
}
