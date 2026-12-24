import { createHash } from 'node:crypto';
import { MessageModel, type TokenUsage } from '../models/message.model.js';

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
    const messages = await MessageModel.find({ chatId }).sort({ createdAt: -1 }).limit(limit).exec();
    return messages.reverse();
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
}

/** Shared message persistence adapter. */
export const messageDAO = new MessageDAO();
