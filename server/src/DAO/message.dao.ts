import { MessageModel, type TokenUsage } from '../models/message.model.js';
import { Types } from 'mongoose';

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

  /** Searches messages and joins their owner-scoped conversations in one aggregation. */
  async searchByUser(userId: string, query: string) {
    return MessageModel.aggregate([
      {
        $match: {
          userId: new Types.ObjectId(userId),
          $text: { $search: query },
        },
      },
      {
        $set: {
          score: { $meta: 'textScore' },
        },
      },
      {
        $sort: { score: -1 },
      },
      {
        $lookup: {
          from: 'chats',
          let: { chatId: '$chatId', messageUserId: '$userId' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [{ $eq: ['$_id', '$$chatId'] }, { $eq: ['$userId', '$$messageUserId'] }],
                },
              },
            },
            {
              $project: { _id: 0, title: 1 },
            },
          ],
          as: 'chat',
        },
      },
      {
        $unwind: '$chat',
      },
      {
        $project: {
          _id: 1,
          chatId: 1,
          content: 1,
          chatTitle: '$chat.title',
        },
      },
      {
        $limit: 20,
      },
    ]).exec();
  }

  /** Retrieves the earliest user message in a chat. */
  async findFirstUserMessage(chatId: string) {
    return MessageModel.findOne({ chatId, role: 'user' }).sort({ createdAt: 1, _id: 1 }).exec();
  }
}

/** Shared message persistence adapter. */
export const messageDAO = new MessageDAO();
