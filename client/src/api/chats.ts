import { request, requestStream } from './client.ts';

export type Chat = { id: string; title: string; updatedAt?: string; disabledTools?: string[], projectId?: string | null };
export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  isEstimated?: boolean;
};
export type Message = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolsUsed?: string[];
  usage?: TokenUsage;
};

export interface ProjectChatsResponse {
  conversations: Chat[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
}

export async function listChats(): Promise<Chat[]> {
  return (await request<{ conversations: Chat[] }>('/conversation')).conversations;
}

export async function getChat(chatId: string): Promise<Chat> {
  return (await request<{ conversation: Chat }>(`/conversation/${chatId}`)).conversation;
}

export async function listMessages(chatId: string): Promise<Message[]> {
  return (await request<{ messages: Message[] }>(`/conversation/${chatId}/messages`)).messages;
}


export async function listProjectChats(
  projectId: string,
  page = 1,
  limit = 20,
): Promise<ProjectChatsResponse> {
  return request<ProjectChatsResponse>(
    `/conversation/project/${projectId}?page=${page}&limit=${limit}`,
  );
}

export async function updateChatTools(chatId: string, disabledTools: string[]): Promise<Chat> {
  return (await request<{ conversation: Chat }>(`/conversation/${chatId}/tools`, {
    method: 'PATCH',
    body: JSON.stringify({ disabledTools }),
  })).conversation;
}

export async function renameChat(chatId: string, title: string): Promise<Chat> {
  return (await request<{ conversation: Chat }>(`/conversation/${chatId}`, {
    method: 'PATCH',
    body: JSON.stringify({ title }),
  })).conversation;
}

/** Streams a reply, continuing `conversationId` when given or starting a new conversation otherwise. */
export function streamMessage(
  content: string,
  conversationId?: string,
  disabledTools?: string[],
  projectId?: string,
): Promise<Response> {
  return requestStream('/conversation', {
    method: 'POST',
    body: JSON.stringify({
      content,
      conversationId,
      disabledTools: conversationId || !disabledTools?.length
        ? undefined
        : disabledTools,
      projectId: conversationId ? undefined : projectId,
    }),
  });
}

export async function assignChatToProject(
  chatId: string,
  projectId: string,
): Promise<Chat> {
  return (await request<{ conversation: Chat }>(`/conversation/${chatId}/project`, {
    method: 'PATCH',
    body: JSON.stringify({ projectId }),
  })).conversation;
}

export async function removeChatFromProject(chatId: string): Promise<Chat> {
  return (await request<{ conversation: Chat }>(`/conversation/${chatId}/project`, {
    method: 'DELETE',
  })).conversation;
/** Streams a replacement for the latest assistant answer in a conversation. */
export function streamRegenerate(chatId: string): Promise<Response> {
  return requestStream(`/conversation/${chatId}/regenerate`, { method: 'POST' });
}
