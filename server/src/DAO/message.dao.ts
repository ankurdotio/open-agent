import { createHash } from 'node:crypto';
import { MessageModel, type TokenUsage } from '../models/message.model.js';
import { Types } from 'mongoose';

// Check the exact proposal on confirmation without storing the unconfirmed fact in chat history.
function proposalHash(content: string) {
  return createHash('sha256').update(content).digest('hex');
}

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
    memoryProposal?: string;
  }) {
    const { memoryProposal, ...message } = input;
    return MessageModel.create({
      ...message,
      ...(memoryProposal ? { memoryProposalHash: proposalHash(memoryProposal) } : {}),
    });
  }

  /** Lists all messages in chronological order. */
  async listByChat(chatId: string) {
    return MessageModel.find({ chatId }).sort({ createdAt: 1 }).exec();
  }

  /** Loads the newest history window and returns it in chronological order. */
  async findRecentForChat(chatId: string, limit: number) {
    const messages = await MessageModel.find({ chatId }).sort({ createdAt: -1, _id: -1 }).limit(limit).exec();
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
        $limit: 20,
      },
      {
        $lookup: {
          from: 'chats',
          let: { chatId: '$chatId', messageUserId: '$userId' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ['$_id', '$$chatId'] },
                    { $eq: ['$userId', '$$messageUserId'] },
                  ],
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
    ]).exec();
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

  /** Replaces an assistant message when it belongs to the specified user and chat. */
  async updateAssistantForRegeneration(input: {
    messageId: string;
    chatId: string;
    userId: string;
    content: string;
    toolsUsed: string[];
    usage?: TokenUsage;
  }) {
    return MessageModel.findOneAndUpdate(
      {
        _id: input.messageId,
        chatId: input.chatId,
        userId: input.userId,
        role: 'assistant',
      },
      {
        $set: {
          content: input.content,
          toolsUsed: input.toolsUsed,
          ...(input.usage ? { usage: input.usage } : {}),
        },
        ...(!input.usage ? { $unset: { usage: 1 } } : {}),
      },
      { new: true, runValidators: true },
    ).exec();
  }

  /** Retrieves the earliest user message in a chat. */
  async findFirstUserMessage(chatId: string) {
    return MessageModel.findOne({ chatId, role: 'user' }).sort({ createdAt: 1, _id: 1 }).exec();
  }

  /** Only the owner can confirm the pending proposal for this reply. */
  async hasMemoryProposal(userId: string, messageId: string, content: string) {
    return MessageModel.exists({
      _id: messageId,
      userId,
      role: 'assistant',
      memoryProposalHash: proposalHash(content),
    }).exec();
  }

  /** Marks the owner's assistant message after a memory save has succeeded. */
  async markMemoryUpdated(userId: string, messageId: string) {
    return MessageModel.findOneAndUpdate(
      { _id: messageId, userId, role: 'assistant' },
      { $set: { memoryUpdated: true }, $unset: { memoryProposalHash: 1 } },
      { new: true },
    ).exec();
  }

  /** Lists a bounded batch of a chat's messages for its owner, oldest first. */
  async listBatchByChatForUser(
    chatId: string,
    userId: string,
    limit: number,
    after?: { createdAt: Date; id: string },
  ) {
    const filter = after
      ? {
        chatId,
        userId,
        $or: [
          { createdAt: { $gt: after.createdAt } },
          { createdAt: after.createdAt, _id: { $gt: after.id } },
        ],
      }
      : { chatId, userId };
    return MessageModel.find(filter).sort({ createdAt: 1, _id: 1 }).limit(limit).exec();
  }
}

/** Shared message persistence adapter. */
export const messageDAO = new MessageDAO();
