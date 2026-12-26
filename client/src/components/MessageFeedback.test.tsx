import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rateMessage, type Message } from '../api/chats.ts';
import { MessageFeedback } from './MessageFeedback.tsx';

vi.mock('../api/chats.ts', () => ({ rateMessage: vi.fn() }));

const rateMessageMock = vi.mocked(rateMessage);
const scrollIntoView = vi.fn();
const answer: Message = { id: 'answer-1', role: 'assistant', content: 'Hello!' };

/** Renders the feedback buttons inside a chat page URL, which is where the chat id comes from. */
function renderFeedback(message: Message = answer) {
  return render(
    <MemoryRouter initialEntries={['/chats/chat-1']}>
      <Routes>
        <Route path="/chats/:chatId" element={<MessageFeedback message={message} />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('MessageFeedback', () => {
  beforeEach(() => {
    rateMessageMock.mockReset();
    scrollIntoView.mockReset();
    // jsdom has no layout, so it does not provide scrollIntoView.
    Element.prototype.scrollIntoView = scrollIntoView;
    // The fake server returns the rating it was sent, like the real API does.
    rateMessageMock.mockImplementation(async (_chatId, _messageId, rating, reason) =>
      ({ ...answer, rating, ratingReason: reason }));
  });

  it('saves a thumbs up and clears it when pressed again', async () => {
    const user = userEvent.setup();
    renderFeedback();
    const thumbsUp = screen.getByRole('button', { name: 'Good answer' });

    await user.click(thumbsUp);
    expect(rateMessageMock).toHaveBeenLastCalledWith('chat-1', 'answer-1', 'up', undefined);
    expect(thumbsUp).toHaveAttribute('aria-pressed', 'true');

    await user.click(thumbsUp);
    expect(rateMessageMock).toHaveBeenLastCalledWith('chat-1', 'answer-1', null, undefined);
    expect(thumbsUp).toHaveAttribute('aria-pressed', 'false');
  });

  it('saves a thumbs down at once, then sends the optional reason', async () => {
    const user = userEvent.setup();
    renderFeedback();

    await user.click(screen.getByRole('button', { name: 'Bad answer' }));
    expect(rateMessageMock).toHaveBeenLastCalledWith('chat-1', 'answer-1', 'down', undefined);
    // The box can open below the visible chat, so it takes focus and the whole form scrolls into view.
    const reasonBox = screen.getByLabelText('What went wrong? (optional)');
    expect(reasonBox).toHaveFocus();
    expect(scrollIntoView.mock.contexts).toEqual([reasonBox.closest('form')]);
    // Send stays disabled until a reason is typed; spaces alone don't count.
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    await user.type(screen.getByLabelText('What went wrong? (optional)'), '   ');
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();

    await user.clear(screen.getByLabelText('What went wrong? (optional)'));
    await user.type(screen.getByLabelText('What went wrong? (optional)'), 'It was wrong');
    await user.click(screen.getByRole('button', { name: 'Send' }));

    expect(rateMessageMock).toHaveBeenLastCalledWith('chat-1', 'answer-1', 'down', 'It was wrong');
    expect(screen.queryByLabelText('What went wrong? (optional)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bad answer' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Bad answer' })).toHaveFocus();
  });

  it('closes the reason box without sending when Skip is pressed', async () => {
    const user = userEvent.setup();
    renderFeedback();

    await user.click(screen.getByRole('button', { name: 'Bad answer' }));
    await user.click(screen.getByRole('button', { name: 'Skip' }));

    expect(rateMessageMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText('What went wrong? (optional)')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bad answer' })).toHaveFocus();
  });

  it('shows a rating that was saved before the page was reloaded', () => {
    renderFeedback({ ...answer, rating: 'down' });

    expect(screen.getByRole('button', { name: 'Bad answer' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Good answer' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('keeps the old rating and shows an error when saving fails', async () => {
    const user = userEvent.setup();
    rateMessageMock.mockRejectedValue(new Error('Network down'));
    renderFeedback();

    await user.click(screen.getByRole('button', { name: 'Good answer' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Could not save your feedback.');
    expect(screen.getByRole('button', { name: 'Good answer' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('shows nothing outside a chat page', () => {
    render(<MessageFeedback message={answer} />);

    expect(screen.queryByRole('button', { name: 'Good answer' })).not.toBeInTheDocument();
  });
});
