import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import UpdatePrompt from './UpdatePrompt';
import { registerServiceWorker } from '../pwa/registerSW';

vi.mock('../pwa/registerSW', () => ({
  registerServiceWorker: vi.fn(),
}));

const updateSW = vi.fn(async (_reloadPage?: boolean) => undefined);

let callbacks: Parameters<typeof registerServiceWorker>[0] | undefined;

describe('UpdatePrompt', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    callbacks = undefined;
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });

    vi.mocked(registerServiceWorker).mockImplementation((options) => {
      callbacks = options;
      return updateSW;
    });
  });

  it('registers the service worker when mounted', async () => {
    render(<UpdatePrompt />);

    await waitFor(() => {
      expect(registerServiceWorker).toHaveBeenCalledTimes(1);
    });
  });

  it('displays notification when an update is available', async () => {
    render(<UpdatePrompt />);

    act(() => {
      callbacks?.onNeedRefresh();
    });

    expect(screen.getByText('Update available')).toBeInTheDocument();
    expect(screen.getByText(/new version of QuietChat/i)).toBeInTheDocument();
  });

  it('dismisses the update notification when Later is clicked', async () => {
    const user = userEvent.setup();

    render(<UpdatePrompt />);

    act(() => {
      callbacks?.onNeedRefresh();
    });

    await user.click(screen.getByRole('button', { name: 'Later' }));

    expect(screen.queryByText('Update available')).not.toBeInTheDocument();
  });

  it('activates the update when Update now is clicked', async () => {
    const user = userEvent.setup();

    render(<UpdatePrompt />);

    act(() => {
      callbacks?.onNeedRefresh();
    });

    await user.click(screen.getByRole('button', { name: 'Update now' }));

    await waitFor(() => {
      expect(updateSW).toHaveBeenCalledWith(true);
    });
  });

  it('disables updates while a chat is active', async () => {
    render(<UpdatePrompt isChatActive />);

    act(() => {
      callbacks?.onNeedRefresh();
    });

    expect(
      screen.getByRole('button', { name: 'Update now' }),
    ).toBeDisabled();

    expect(
      screen.getByText(/finish your active chat/i),
    ).toBeInTheDocument();

    expect(updateSW).not.toHaveBeenCalled();
  });

  it('allows updates after chat activity finishes', async () => {
    const user = userEvent.setup();

    const { rerender } = render(<UpdatePrompt isChatActive />);

    act(() => {
      callbacks?.onNeedRefresh();
    });

    rerender(<UpdatePrompt isChatActive={false} />);

    const updateButton = screen.getByRole('button', {
      name: 'Update now',
    });

    expect(updateButton).toBeEnabled();

    await user.click(updateButton);

    expect(updateSW).toHaveBeenCalledWith(true);
  });

  it('displays the offline-ready notification', () => {
    render(<UpdatePrompt />);

    act(() => {
      callbacks?.onOfflineReady();
    });

    expect(
      screen.getByText(/cached for offline startup.*chats need an internet connection/i),
    ).toBeInTheDocument();
  });

  it('leaves the composer clear when the chat already has an offline banner', () => {
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    render(<UpdatePrompt hasOfflineBanner />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('explains unavailable chats on a cold offline launch', async () => {
    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: false,
    });

    render(<UpdatePrompt />);

    expect(
      screen.getByText(/you’re offline.*chats need an internet connection to load/i),
    ).toBeInTheDocument();

    Object.defineProperty(navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    act(() => {
      window.dispatchEvent(new Event('online'));
    });

    await waitFor(() => {
      expect(
        screen.queryByText(/you’re offline.*chats need an internet connection to load/i),
      ).not.toBeInTheDocument();
    });
  });

  it('restores the update button when updating fails', async () => {
    const user = userEvent.setup();

    updateSW.mockRejectedValueOnce(new Error('Update failed'));

    render(<UpdatePrompt />);

    act(() => {
      callbacks?.onNeedRefresh();
    });

    await user.click(screen.getByRole('button', { name: 'Update now' }));

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Update now' }),
      ).toBeEnabled();
    });
  });
});
