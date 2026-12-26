import { request, requestStream } from './client.ts';

export type Chat = { id: string; title: string; updatedAt?: string; disabledTools?: string[] };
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

export type MessageSearchResult = {
  chatId: string;
  chatTitle: string;
  messageId: string;
  snippet: string;
};

export async function listChats(): Promise<Chat[]> {
  return (await request<{ conversations: Chat[] }>('/conversation')).conversations;
}

export async function getChat(chatId: string): Promise<Chat> {
  return (await request<{ conversation: Chat }>(`/conversation/${chatId}`)).conversation;
}

export async function listMessages(chatId: string): Promise<Message[]> {
  return (await request<{ messages: Message[] }>(`/conversation/${chatId}/messages`)).messages;
}

export async function searchMessages(q: string): Promise<MessageSearchResult[]> {
  return (
    await request<{ results: MessageSearchResult[] }>(`/conversation/search?q=${encodeURIComponent(q)}`)
  ).results;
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
): Promise<Response> {
  return requestStream('/conversation', {
    method: 'POST',
    body: JSON.stringify({
      content,
      conversationId,
      disabledTools: conversationId || !disabledTools?.length ? undefined : disabledTools,
    }),
  });
}

/** Streams a replacement for the latest assistant answer in a conversation. */
export function streamRegenerate(chatId: string): Promise<Response> {
  return requestStream(`/conversation/${chatId}/regenerate`, { method: 'POST' });
}
