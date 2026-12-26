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
    const messages = await MessageModel.find({ chatId })
      .sort({ createdAt: -1 })
      .limit(limit)
      .exec();
    return messages.reverse();
  }

  /** Deletes all messages belonging to a chat. */
  async deleteByChat(chatId: string): Promise<void> {
    await MessageModel.deleteMany({ chatId }).exec();
  }

  /** Finds a message inside a chat. */
  async findByIdForChat(messageId: string, chatId: string) {
    return MessageModel.findOne({ _id: messageId, chatId }).exec();
  }

  /** Gets messages up to the selected message in order. */
  async findBatchThroughMessage(
    chatId: string,
    selectedCreatedAt: Date,
    selectedId: string,
    limit: number,
    after?: { createdAt: Date; id: string },
  ) {
    const conditions: Record<string, unknown>[] = [
      {
        $or: [
          { createdAt: { $lt: selectedCreatedAt } },
          { createdAt: selectedCreatedAt, _id: { $lte: selectedId } },
        ],
      },
    ];

    if (after) {
      conditions.push({
        $or: [
          { createdAt: { $gt: after.createdAt } },
          { createdAt: after.createdAt, _id: { $gt: after.id } },
        ],
      });
    }

    return MessageModel.find({ chatId, $and: conditions })
      .sort({ createdAt: 1, _id: 1 })
      .limit(limit)
      .exec();
  }

  /** Retrieves the earliest user message in a chat. */
  async findFirstUserMessage(chatId: string) {
    return MessageModel.findOne({ chatId, role: 'user' }).sort({ createdAt: 1, _id: 1 }).exec();
  }
}

/** Shared message persistence adapter. */
export const messageDAO = new MessageDAO();
