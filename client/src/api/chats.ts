
import { request, requestStream } from './client.ts';

export type ResponseStyle = 'default' | 'concise' | 'detailed' | 'friendly';

export const translationLanguages = {
  en: 'English',
  hi: 'Hindi',
  mr: 'Marathi',
  bn: 'Bengali',
  ta: 'Tamil',
  te: 'Telugu',
  gu: 'Gujarati',
  ur: 'Urdu',
} as const;

export type TranslationLanguage = keyof typeof translationLanguages;

export type Chat = {
  id: string;
  title: string;
  updatedAt?: string;
  pinnedAt?: string | null;
  disabledTools?: string[];
  projectId?: string | null;
  style?: ResponseStyle;
};

export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  isEstimated?: boolean;
};
export type ToolStep = {
  name: string;
  input: string;
};
export type ActiveTool = {
  id: string;
  name: string;
  status: 'started' | 'finished';
  input?: string;
};

export type WebSource = {
  title: string;
  url: string;
  snippet?: string;
};

export type Message = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  toolsUsed?: string[];
  toolSteps?: ToolStep[];
  translations?: Partial<Record<TranslationLanguage, string>>;
  usage?: TokenUsage;
  stopped?: boolean;
  sources?: WebSource[];
};

export type ChatAttachment = { name: string; text: string };

export type MessageSearchResult = {
  chatId: string;
  chatTitle: string;
  messageId: string;
  snippet: string;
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

export async function searchMessages(q: string): Promise<MessageSearchResult[]> {
  return (
    await request<{ results: MessageSearchResult[] }>(
      `/conversation/search?q=${encodeURIComponent(q)}`,
    )
  ).results;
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
  return (
    await request<{ conversation: Chat }>(`/conversation/${chatId}/tools`, {
      method: 'PATCH',
      body: JSON.stringify({ disabledTools }),
    })
  ).conversation;
}

export async function updateChatStyle(chatId: string, style: ResponseStyle): Promise<Chat> {
  return (
    await request<{ conversation: Chat }>(`/conversation/${chatId}/style`, {
      method: 'PATCH',
      body: JSON.stringify({ style }),
    })
  ).conversation;
}

export async function renameChat(chatId: string, title: string): Promise<Chat> {
  return (
    await request<{ conversation: Chat }>(`/conversation/${chatId}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    })
  ).conversation;
}

export async function pinChat(chatId: string, pinned: boolean): Promise<Chat> {
  return (
    await request<{ conversation: Chat }>(`/conversation/${chatId}/pin`, {
      method: 'PATCH',
      body: JSON.stringify({ pinned }),
    })
  ).conversation;
}

export async function branchChat(chatId: string, messageId: string): Promise<Chat> {
  return (
    await request<{ conversation: Chat }>(`/conversation/${chatId}/messages/${messageId}/branch`, {
      method: 'POST',
    })
  ).conversation;
}

export async function translateMessage(
  chatId: string,
  messageId: string,
  language: TranslationLanguage,
): Promise<string> {
  return (
    await request<{ translation: string }>(
      `/conversation/${chatId}/messages/${messageId}/translate`,
      { method: 'POST', body: JSON.stringify({ language }) },
    )
  ).translation;
}

/** Streams a reply, continuing `conversationId` when given or starting a new conversation otherwise. */
export function streamMessage(
  content: string,
  conversationId?: string,
  attachment?: ChatAttachment,
  disabledTools?: string[],
  style?: ResponseStyle,
  projectId?: string,
  signal?: AbortSignal,
  webSearch?: boolean,
): Promise<Response> {
  return requestStream('/conversation', {
    method: 'POST',
    body: JSON.stringify({
      content,
      conversationId,
      ...(attachment ? { attachment } : {}),
      disabledTools:
        conversationId || !disabledTools?.length
          ? undefined
          : disabledTools,
      style: conversationId || style === 'default' ? undefined : style,
      ...(webSearch ? { webSearch: true } : {}),
      projectId: conversationId ? undefined : projectId,
    }),
    signal,
  });
}

export async function assignChatToProject(
  chatId: string,
  projectId: string,
): Promise<Chat> {
  return (
    await request<{ conversation: Chat }>(`/conversation/${chatId}/project`, {
      method: 'PATCH',
      body: JSON.stringify({ projectId }),
    })
  ).conversation;
}

export async function removeChatFromProject(chatId: string): Promise<Chat> {
  return (
    await request<{ conversation: Chat }>(`/conversation/${chatId}/project`, {
      method: 'DELETE',
    })
  ).conversation;
}

/** Streams a replacement for the latest assistant answer in a conversation. */
export function streamRegenerate(chatId: string): Promise<Response> {
  return requestStream(`/conversation/${chatId}/regenerate`, { method: 'POST' });
}
