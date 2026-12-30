import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageList } from './MessageList.tsx';
import type { Message } from '../api/chats.ts';
import { installFakeSpeechSynthesis, removeSpeechSynthesis } from '../test/fakeSpeechSynthesis.ts';

const messages: Message[] = [
  { id: 'assistant-1', role: 'assistant', content: 'First reply' },
  { id: 'assistant-2', role: 'assistant', content: 'Second reply' },
];

function list(chatId = 'chat-1') {
  return <MessageList onBranch={vi.fn()} onRegenerate={vi.fn()} chatId={chatId} messages={messages} busy={false} activeTools={[]} onSuggestion={vi.fn()} />;
}

const readButtons = () => screen.queryAllByRole('button', { name: 'Read aloud' });
const stopButtons = () => screen.queryAllByRole('button', { name: 'Stop reading' });

describe('MessageList read aloud', () => {
  let synthesis: ReturnType<typeof installFakeSpeechSynthesis>;

  beforeEach(() => {
    synthesis = installFakeSpeechSynthesis();
  });

  // Unmounting calls cancel(), so clean up the DOM before removing the fake.
  afterEach(() => {
    cleanup();
    removeSpeechSynthesis();
  });

  async function readFirst() {
    const user = userEvent.setup();
    const view = render(list());
    await user.click(readButtons()[0]!);
    return { user, ...view };
  }

  const latestUtterance = () => synthesis.speak.mock.lastCall![0];

  it('starts speech when Read aloud is clicked', async () => {
    await readFirst();

    expect(synthesis.speak).toHaveBeenCalledTimes(1);
    expect(latestUtterance().text).toBe('First reply');
    expect(stopButtons()).toHaveLength(1);
  });

  it('cancels speech when Stop is clicked', async () => {
    const { user } = await readFirst();
    synthesis.cancel.mockClear();

    await user.click(stopButtons()[0]!);

    expect(synthesis.cancel).toHaveBeenCalledTimes(1);
    expect(readButtons()).toHaveLength(2);
  });

  it('cancels the previous message when another one starts', async () => {
    const { user } = await readFirst();
    const first = latestUtterance();
    synthesis.cancel.mockClear();

    await user.click(readButtons()[0]!);
    // The browser reports the end of the cancelled message late.
    act(() => first.onend?.());

    expect(synthesis.cancel).toHaveBeenCalledTimes(1);
    expect(latestUtterance().text).toBe('Second reply');
    expect(stopButtons()).toHaveLength(1);
  });

  it.each(['onend', 'onerror'] as const)('resets the button after %s', async (event) => {
    await readFirst();

    act(() => latestUtterance()[event]?.());

    expect(stopButtons()).toHaveLength(0);
    expect(readButtons()).toHaveLength(2);
  });

  it('hides the button when speech synthesis is unavailable', () => {
    removeSpeechSynthesis();
    render(list());

    expect(readButtons()).toHaveLength(0);
  });

  it('cancels speech when the chat changes', async () => {
    const { rerender } = await readFirst();
    synthesis.cancel.mockClear();

    rerender(list('chat-2'));

    expect(synthesis.cancel).toHaveBeenCalledTimes(1);
    expect(stopButtons()).toHaveLength(0);
  });

    it('shows no button on user or streaming messages', () => {
    render(
      <MessageList onBranch={vi.fn()} onRegenerate={vi.fn()} busy activeTools={[]} onSuggestion={vi.fn()}
        messages={[
          { id: 'user-1', role: 'user', content: 'Hi' },
          { id: 'assistant-pending', role: 'assistant', content: 'Typing' },
        ]} />,
    );

    expect(readButtons()).toHaveLength(0);
  });

  it('cancels speech when a new message is sent', async () => {
    const { rerender } = await readFirst();
    synthesis.cancel.mockClear();

    rerender(<MessageList onBranch={vi.fn()} onRegenerate={vi.fn()} chatId="chat-1" messages={messages} busy activeTools={[]} onSuggestion={vi.fn()} />);

    expect(synthesis.cancel).toHaveBeenCalledTimes(1);
    expect(stopButtons()).toHaveLength(0);
  });

  it('cancels speech when the list unmounts', async () => {
    const { unmount } = await readFirst();
    synthesis.cancel.mockClear();

    unmount();

    expect(synthesis.cancel).toHaveBeenCalledTimes(1);
  });

    it('resets the button when speak throws', async () => {
    synthesis.speak.mockImplementationOnce(() => {
      throw new Error('speak failed');
    });

    await readFirst();

    expect(stopButtons()).toHaveLength(0);
    expect(readButtons()).toHaveLength(2);
  });
});
