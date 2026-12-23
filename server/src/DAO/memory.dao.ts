import { MemoryModel } from "../models/memory.model.js";
import type { Types } from "mongoose";
import type { MemoryRecord } from "../models/memory.model.js";
import { UserModel } from "../models/user.model.js";

export const MAX_MEMORIES_PER_USER = 50; 

export type SaveMemoryResult = { status : 'saved' ; memory : MemoryRecord & { _id: Types.ObjectId}} | {status : 'duplicate'} | {status : 'limit_reached'} ; 

/** Provides the only database access for user memory records. */
export class MemoryDAO {
  /** Lists all memories owned by a user, latest first. */
  async listMemories(userId: string | Types.ObjectId) {
    return MemoryModel.find({ userId }).sort({ createdAt: -1 }).lean().exec();
  }

  /** Saves a memory if it is not a duplicate and the user is under the limit. */
  async saveMemoryWithLimit(userId: string | Types.ObjectId, rawContent: string): Promise<SaveMemoryResult> {
    const content = rawContent.trim();

    const account = await UserModel.findById(userId).select('+memoryCount').lean().exec();
    if (!account) throw new Error('User account not found while saving memory.');
    if (account.memoryCount === undefined) {
      const existingCount = await MemoryModel.countDocuments({ userId }).exec();
      await UserModel.updateOne(
        { _id: userId, memoryCount: { $exists: false } },
        { $set: { memoryCount: existingCount } },
      ).exec();
    }

    const existing = await MemoryModel.findOne({ userId, content }).lean().exec();
    if (existing) {
      return {
        status: 'duplicate',
      };
    }

    const reserved = await UserModel.findOneAndUpdate(
      { _id: userId, memoryCount: { $lt: MAX_MEMORIES_PER_USER } },
      { $inc: { memoryCount: 1 } },
      { new: true },
    ).select('_id').lean().exec();
    if (!reserved) {
      return { status: 'limit_reached' };
    }

    try {
      const memory = await MemoryModel.create({ userId, content });
      return {
        status: 'saved',
        memory: memory.toObject(),
      };
    } catch (error: unknown) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 11000) {
        await UserModel.updateOne({ _id: userId }, { $inc: { memoryCount: -1 } }).exec();
        return {
          status: 'duplicate',
        };
      }
      await UserModel.updateOne({ _id: userId }, { $inc: { memoryCount: -1 } }).exec();
      throw error;
    }
  }

  /** Deletes a single memory owned by the specified user. */
  async deleteMemory(userId: string | Types.ObjectId, memoryId: string | Types.ObjectId) {
    const deleted = await MemoryModel.findOneAndDelete({ _id: memoryId, userId }).lean().exec();
    if (deleted) await UserModel.updateOne({ _id: userId }, { $inc: { memoryCount: -1 } }).exec();
    return deleted;
  }

  /** Deletes all memories owned by the specified user. */
  async deleteAllMemories(userId: string | Types.ObjectId): Promise<number> {
    const result = await MemoryModel.deleteMany({ userId }).exec();
    await UserModel.updateOne({ _id: userId }, { $set: { memoryCount: 0 } }).exec();
    return result.deletedCount;
  }

  async getSettings(userId: string | Types.ObjectId) {
    return UserModel.findById(userId).select('memoryEnabled').lean().exec();
  }

  async setEnabled(userId: string | Types.ObjectId, enabled: boolean) {
    return UserModel.findByIdAndUpdate(userId, { $set: { memoryEnabled: enabled } }, { new: true })
      .select('memoryEnabled').lean().exec();
  }
}

/** Shared memory persistence adapter. */
export const memoryDAO = new MemoryDAO();
