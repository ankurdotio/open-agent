import { request } from './client.ts';
import type { ImportedConversation } from '../utils/parseChatGptExport.ts';

export type ImportedConversationResult = {
  conversation: { id: string; title: string };
  alreadyImported: boolean;
};

/** Sends one selected conversation to the authenticated import endpoint. */
export async function importConversation(
  conversation: ImportedConversation,
): Promise<ImportedConversationResult> {
  return request<ImportedConversationResult>('/import/conversation', {
    method: 'POST',
    body: JSON.stringify({
      originalChatId: conversation.id,
      title: conversation.title,
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt,
      messages: conversation.messages,
    }),
  });
}
