import { MemoryModel } from '../models/memory.model.js';
import mongoose from 'mongoose';
import type { Types } from 'mongoose';
import type { MemoryRecord } from '../models/memory.model.js';
import { UserModel } from '../models/user.model.js';

export const MAX_MEMORIES_PER_USER = 50;

export type SaveMemoryResult =
  | { status: 'saved'; memory: MemoryRecord & { _id: Types.ObjectId } }
  | { status: 'duplicate' }
  | { status: 'limit_reached' }
  | { status: 'disabled' };

/** Provides the only database access for user memory records. */
export class MemoryDAO {
  /** Lists all memories owned by a user, latest first. */
  async listMemories(userId: string | Types.ObjectId) {
    return MemoryModel.find({ userId }).sort({ createdAt: -1 }).lean().exec();
  }

  /** Saves a memory if it is not a duplicate and the user is under the limit. */
  async saveMemoryWithLimit(userId: string | Types.ObjectId, rawContent: string): Promise<SaveMemoryResult> {
    const content = rawContent.trim();
    const session = await mongoose.startSession();
    try {
      let result: SaveMemoryResult = { status: 'limit_reached' };
      await session.withTransaction(async () => {
        const account = await UserModel.findById(userId)
          .select('+memoryCount')
          .session(session)
          .lean()
          .exec();
        if (!account) throw new Error('User account not found while saving memory.');
        if (account.memoryEnabled === false) {
          result = { status: 'disabled' };
          return;
        }

        const existing = await MemoryModel.findOne({ userId, content }).session(session).lean().exec();
        if (existing) {
          result = { status: 'duplicate' };
          return;
        }

        const reserved = await UserModel.findOneAndUpdate(
          { _id: userId, memoryEnabled: { $ne: false }, memoryCount: { $lt: MAX_MEMORIES_PER_USER } },
          { $inc: { memoryCount: 1 } },
          { new: true, session },
        )
          .select('_id')
          .lean()
          .exec();
        if (!reserved) {
          const current = await UserModel.findById(userId)
            .select('memoryEnabled')
            .session(session)
            .lean()
            .exec();
          result = current?.memoryEnabled === false ? { status: 'disabled' } : { status: 'limit_reached' };
          return;
        }

        const [memory] = await MemoryModel.create([{ userId, content }], { session });
        result = { status: 'saved', memory: memory.toObject() };
      });
      return result;
    } catch (error: unknown) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
        return { status: 'duplicate' };
      }
      throw error;
    } finally {
      await session.endSession();
    }
  }

  /** Deletes a single memory owned by the specified user. */
  async deleteMemory(userId: string | Types.ObjectId, memoryId: string | Types.ObjectId) {
    const session = await mongoose.startSession();
    try {
      let deleted = null;
      await session.withTransaction(async () => {
        deleted = await MemoryModel.findOneAndDelete({ _id: memoryId, userId })
          .session(session)
          .lean()
          .exec();
        if (deleted)
          await UserModel.updateOne({ _id: userId }, { $inc: { memoryCount: -1 } }, { session }).exec();
      });
      return deleted;
    } finally {
      await session.endSession();
    }
  }

  /** Deletes all memories owned by the specified user. */
  async deleteAllMemories(userId: string | Types.ObjectId): Promise<number> {
    const session = await mongoose.startSession();
    try {
      let deletedCount = 0;
      await session.withTransaction(async () => {
        const result = await MemoryModel.deleteMany({ userId }, { session }).exec();
        deletedCount = result.deletedCount;
        await UserModel.updateOne({ _id: userId }, { $set: { memoryCount: 0 } }, { session }).exec();
      });
      return deletedCount;
    } finally {
      await session.endSession();
    }
  }

  async getSettings(userId: string | Types.ObjectId) {
    return UserModel.findById(userId).select('memoryEnabled').lean().exec();
  }

  async setEnabled(userId: string | Types.ObjectId, enabled: boolean) {
    return UserModel.findByIdAndUpdate(userId, { $set: { memoryEnabled: enabled } }, { new: true })
      .select('memoryEnabled')
      .lean()
      .exec();
  }
}

/** Shared memory persistence adapter. */
export const memoryDAO = new MemoryDAO();
