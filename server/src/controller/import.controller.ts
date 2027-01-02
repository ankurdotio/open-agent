import { Types } from 'mongoose';
import type { RequestHandler } from 'express';
import { matchedData } from 'express-validator';
import { chatDAO } from '../DAO/chat.dao.js';
import type { ChatDAO } from '../DAO/chat.dao.js';
import { messageDAO } from '../DAO/message.dao.js';
import type { ImportedMessageInput, MessageDAO } from '../DAO/message.dao.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/apiResponse.js';

type ImportBody = {
  originalChatId: string;
  title: string;
  createdAt?: string | null;
  updatedAt?: string | null;
  messages: ImportedMessageInput[];
};

function isDuplicateKeyError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

/** Handles importing one owner-scoped conversation from an external export. */
export class ImportController {
  constructor(
    private readonly chats: ChatDAO = chatDAO,
    private readonly messages: MessageDAO = messageDAO,
  ) {}

  importConversation: RequestHandler = async (req, res) => {
    const { originalChatId, title, createdAt, updatedAt, messages } = matchedData<ImportBody>(req);
    const userId = req.userId!;
    const existing = await this.chats.findImportedForUser(userId, originalChatId);
    if (existing) {
      sendSuccess(res, 200, 'Conversation was already imported', {
        conversation: existing,
        alreadyImported: true,
      });
      return;
    }

    const chatId = new Types.ObjectId().toString();
    let conversation;
    try {
      await this.messages.createImported(
        chatId,
        userId,
        messages.map((message) => ({
          ...message,
          createdAt: message.createdAt ? new Date(message.createdAt) : null,
        })),
      );
      conversation = await this.chats.createImported(
        chatId,
        userId,
        originalChatId,
        title,
        createdAt ? new Date(createdAt) : null,
        updatedAt ? new Date(updatedAt) : null,
      );
    } catch (error) {
      await this.messages.deleteByChat(chatId);
      await this.chats.deleteById(chatId);
      if (isDuplicateKeyError(error)) {
        const duplicate = await this.chats.findImportedForUser(userId, originalChatId);
        if (duplicate) {
          sendSuccess(res, 200, 'Conversation was already imported', {
            conversation: duplicate,
            alreadyImported: true,
          });
          return;
        }
      }
      throw error;
    }

    if (!conversation) throw new AppError(500, 'IMPORT_FAILED', 'Conversation could not be imported');
    sendSuccess(res, 201, 'Conversation imported', { conversation, alreadyImported: false });
  };
}
