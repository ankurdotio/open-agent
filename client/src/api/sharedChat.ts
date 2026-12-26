
import { request } from './client.ts';

export type SharedMessage = {
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
};

export type SharedConversation = {
  title: string;
  messages: SharedMessage[];
};

export type SharedChat = {
  shareId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

/** Creates a share link or updates the existing snapshot for a conversation. */
export async function createSharedChat(conversationId: string): Promise<{ shareId: string }> {
  return request<{ shareId: string }>(`/shared/conversation/${conversationId}`, {
    method: 'POST',
  });
}

/** Retrieves the current user's shared conversations. */
export async function listSharedChats(): Promise<SharedChat[]> {
  return (await request<{ sharedChats: SharedChat[] }>('/shared')).sharedChats;
}

/** Deletes a share link owned by the current user. */
export async function deleteSharedChat(shareId: string): Promise<void> {
  await request< Record<string, never> >(`/shared/${shareId}`, {
    method: 'DELETE',
  });
}

/** Retrieves a public, read-only conversation snapshot. */
export async function getSharedChat(shareId: string): Promise<SharedConversation> {
  return request<SharedConversation>(`/shared/${shareId}`);
}
