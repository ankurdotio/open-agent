import { randomBytes } from 'node:crypto';
import { SharedChatModel, type SharedMessage } from '../models/sharedChat.model.js';

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

/** Provides persistence for public share links, scoped to their owner where needed. */
export class SharedChatDAO {
  /**
   * Creates the chat's share link, or updates its snapshot when the owner
   * shares again. The same link keeps working with the newer snapshot.
   */
  async upsertForUser(input: { userId: string; chatId: string; title: string; messages: SharedMessage[] }) {
    const update = { $set: { title: input.title, messages: input.messages } };
    try {
      return await SharedChatModel.findOneAndUpdate(
        { userId: input.userId, chatId: input.chatId },
        // 24 random bytes is 192 bits, well past the 128-bit minimum.
        { ...update, $setOnInsert: { shareId: randomBytes(24).toString('base64url') } },
        { new: true, upsert: true, runValidators: true },
      ).exec();
    } catch (error) {
      // Two first-time shares at once: one insert wins, the other retries as
      // a plain update of the winner instead of failing.
      if (!isDuplicateKeyError(error)) throw error;
      const existing = await SharedChatModel.findOneAndUpdate(
        { userId: input.userId, chatId: input.chatId },
        update,
        { new: true, runValidators: true },
      ).exec();
      if (!existing) throw error;
      return existing;
    }
  }

  /** Lists a user's share links, newest first, without their snapshots. */
  async listByUser(userId: string) {
    return SharedChatModel.find({ userId })
      .select('-messages')
      .sort({ updatedAt: -1, _id: -1 })
      .limit(100)
      .exec();
  }

  /** Finds a share link by its public id. */
  async findByShareId(shareId: string) {
    return SharedChatModel.findOne({ shareId }).exec();
  }

  /** Deletes a share link only when it belongs to the supplied user. */
  async deleteForUser(shareId: string, userId: string) {
    return SharedChatModel.findOneAndDelete({ shareId, userId }).exec();
  }

  /** Deletes a share link by its public id, for stale-link cleanup. */
  async deleteByShareId(shareId: string): Promise<void> {
    await SharedChatModel.deleteOne({ shareId }).exec();
  }

  /** Deletes every share link for a chat, e.g. when the chat is deleted. */
  async deleteByChat(chatId: string): Promise<void> {
    await SharedChatModel.deleteMany({ chatId }).exec();
  }

  /** Deletes every share link a user owns, e.g. when the account is deleted. */
  async deleteByUser(userId: string): Promise<void> {
    await SharedChatModel.deleteMany({ userId }).exec();
  }
}

/** Shared share-link persistence adapter. */
export const sharedChatDAO = new SharedChatDAO();
