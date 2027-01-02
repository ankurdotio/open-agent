import { ApiError, request } from './client.ts';

export type ShareLink = {
  shareId: string;
  chatId: string;
  title: string;
  path: string;
  createdAt: string;
  updatedAt: string;
  messageCount?: number;
};

export type SharedMessage = {
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
};

export type SharedChat = {
  title: string;
  messages: SharedMessage[];
  createdAt: string;
  sharedAt: string;
};

/** Creates the chat's share link, or refreshes its snapshot when sharing again. */
export async function createShareLink(chatId: string): Promise<ShareLink> {
  return (
    await request<{ share: ShareLink }>('/share', {
      method: 'POST',
      body: JSON.stringify({ chatId }),
    })
  ).share;
}

/** Lists the signed-in user's share links. */
export async function listShareLinks(): Promise<ShareLink[]> {
  return (await request<{ shares: ShareLink[] }>('/share')).shares;
}

/** Deletes a share link so its public page stops working at once. */
export async function deleteShareLink(shareId: string): Promise<void> {
  await request<{ shareId: string }>(`/share/${encodeURIComponent(shareId)}`, {
    method: 'DELETE',
  });
}

/**
 * Loads a public shared chat without any sign-in. This deliberately avoids
 * the authenticated request helper, so no access token is sent and an
 * expired session never interferes with reading a shared link.
 */
export async function getSharedChat(shareId: string): Promise<SharedChat> {
  const response = await fetch(`/api/shared/${encodeURIComponent(shareId)}`);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new ApiError('Unable to load this shared chat.', response.status);
  }
  const envelope = payload as {
    success?: boolean;
    message?: string;
    data?: { sharedChat: SharedChat };
  };
  if (!response.ok || envelope.success !== true || !envelope.data) {
    throw new ApiError(
      typeof envelope.message === 'string' && envelope.message
        ? envelope.message
        : 'Unable to load this shared chat.',
      response.status,
    );
  }
  return envelope.data.sharedChat;
}
