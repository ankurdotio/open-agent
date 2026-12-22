
import { randomBytes } from 'node:crypto';
import { SharedChatModel } from '../models/sharedChat.model.js';

interface SharedMessageInput {
  role: 'user' | 'assistant';
  content: string;
  createdAt: Date;
}

interface SaveSharedChatInput {
  userId: string;
  chatId: string;
  title: string;
  messages: SharedMessageInput[];
}

/** Handles persistence for shared conversations. */
export class SharedChatDAO {
  /**
   * Creates a share or updates the existing share for this conversation.
   * The share ID stays the same when an existing share is updated.
   */
  async createOrUpdate(input: SaveSharedChatInput) {
    const shareId = randomBytes(32).toString('hex');

    return SharedChatModel.findOneAndUpdate(
      {
        userId: input.userId,
        chatId: input.chatId,
      },
      {
        $set: {
          title: input.title,
          messages: input.messages,
        },
        $setOnInsert: {
          shareId,
          userId: input.userId,
          chatId: input.chatId,
        },
      },
      {
        new: true,
        upsert: true,
        runValidators: true,
        setDefaultsOnInsert: true,
      },
    ).exec();
  }

  /** Lists shares belonging to one user. */
  async listByUser(userId: string) {
    return SharedChatModel.find({ userId })
      .sort({ updatedAt: -1 })
      .exec();
  }

  /** Finds a share using its public ID. */
  async findByShareId(shareId: string) {
    return SharedChatModel.findOne({ shareId }).exec();
  }

  /** Deletes a share only when it belongs to the supplied user. */
  async deleteByShareIdForUser(shareId: string, userId: string) {
    return SharedChatModel.findOneAndDelete({
      shareId,
      userId,
    }).exec();
  }
}

/** Shared chat persistence adapter. */
export const sharedChatDAO = new SharedChatDAO();
