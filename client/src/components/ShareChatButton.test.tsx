import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createShareLink, deleteShareLink, listShareLinks, type ShareLink } from '../api/share.ts';
import { ShareChatButton } from './ShareChatButton.tsx';

vi.mock('../api/share.ts', () => ({
  createShareLink: vi.fn(),
  deleteShareLink: vi.fn(),
  listShareLinks: vi.fn(),
}));

const link: ShareLink = {
  shareId: 'a'.repeat(32),
  chatId: 'chat-1',
  title: 'Trip plan',
  path: `/share/${'a'.repeat(32)}`,
  createdAt: '2027-01-02T10:00:00.000Z',
  updatedAt: '2027-01-02T10:00:00.000Z',
  messageCount: 2,
};

describe('ShareChatButton', () => {
  beforeEach(() => {
    vi.mocked(listShareLinks).mockReset().mockResolvedValue([]);
    vi.mocked(createShareLink).mockReset().mockResolvedValue(link);
    vi.mocked(deleteShareLink).mockReset().mockResolvedValue(undefined);
  });

  it('warns anyone with the link may see the chat, then creates and copies it', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    render(<ShareChatButton chatId="chat-1" />);

    await user.click(screen.getByRole('button', { name: 'Share chat' }));
    expect(await screen.findByText(/Anyone with the link may see the shared content/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Create share link' }));
    const input = await screen.findByLabelText('Share link');
    expect(input).toHaveValue(`${window.location.origin}${link.path}`);
    expect(createShareLink).toHaveBeenCalledWith('chat-1');

    await user.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}${link.path}`);
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });

  it('shows an existing link and can update or delete it', async () => {
    const user = userEvent.setup();
    vi.mocked(listShareLinks).mockResolvedValue([link]);
    render(<ShareChatButton chatId="chat-1" />);

    await user.click(screen.getByRole('button', { name: 'Share chat' }));
    expect(await screen.findByLabelText('Share link')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Update snapshot' }));
    expect(createShareLink).toHaveBeenCalledWith('chat-1');

    await user.click(screen.getByRole('button', { name: 'Delete link' }));
    expect(deleteShareLink).toHaveBeenCalledWith(link.shareId);
    expect(await screen.findByRole('button', { name: 'Create share link' })).toBeInTheDocument();
  });
});
