import { MessageModel, type TokenUsage } from '../models/message.model.js';

/** Provides persistence for a chat's messages. */
export class MessageDAO {
  /** Creates a user or assistant message. */
  async create(input: {
    chatId: string;
    userId: string;
    role: 'user' | 'assistant';
    content: string;
    toolsUsed?: string[];
    usage?: TokenUsage;
  }) {
    return MessageModel.create(input);
  }

  /** Lists all messages in chronological order. */
  async listByChat(chatId: string) {
    return MessageModel.find({ chatId }).sort({ createdAt: 1 }).exec();
  }

  /** Loads the newest history window and returns it in chronological order. */
  async findRecentForChat(chatId: string, limit: number) {
    const messages = await MessageModel.find({ chatId }).sort({ createdAt: -1 }).limit(limit).exec();
    return messages.reverse();
  }

  /** Retrieves the earliest user message in a chat. */
  async findFirstUserMessage(chatId: string) {
    return MessageModel.findOne({ chatId, role: 'user' }).sort({ createdAt: 1, _id: 1 }).exec();
  }

  /** Retrieves the latest user message in a chat. */
  async findLatestUserMessage(chatId: string) {
    return MessageModel.findOne({ chatId, role: 'user' }).sort({ createdAt: -1, _id: -1 }).exec();
  }

  /** Updates a user's message content. */
  async updateUserMessage(messageId: string, chatId: string, userId: string, content: string) {
    return MessageModel.findOneAndUpdate(
      { _id: messageId, chatId, userId, role: 'user' },
      { $set: { content } },
      { new: true, runValidators: true },
    ).exec();
  }

  /** Deletes assistant replies strictly after the specified user message. */
  async deleteAssistantRepliesAfter(chatId: string, messageCreatedAt: Date, messageId: string) {
    return MessageModel.deleteMany({
      chatId,
      role: 'assistant',
      $or: [
        { createdAt: { $gt: messageCreatedAt } },
        { createdAt: messageCreatedAt, _id: { $gt: messageId } },
      ],
    }).exec();
  }
}

/** Shared message persistence adapter. */
export const messageDAO = new MessageDAO();
