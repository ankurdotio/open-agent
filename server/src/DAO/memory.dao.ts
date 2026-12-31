import type { Types } from 'mongoose';
import mongoose from 'mongoose';
import { UserModel } from '../models/user.model.js';

export const MAX_MEMORIES_PER_USER = 50;

export interface MemoryRecord {
  _id: Types.ObjectId;
  content: string;
  createdAt: Date;
}

export type SaveMemoryResult =
  | { status: 'saved'; memory: MemoryRecord }
  | { status: 'duplicate' }
  | { status: 'limit_reached' }
  | { status: 'disabled' }
  | { status: 'invalid_content' }
  | { status: 'sensitive_content' };

export function sanitizeMemoryContent(rawContent: string): string {
  const withoutControls = Array.from(rawContent, (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint <= 0x1f ||
      (codePoint >= 0x7f && codePoint <= 0x9f) ||
      codePoint === 0x2028 ||
      codePoint === 0x2029
      ? ' '
      : character;
  }).join('');
  return withoutControls.replace(/\s+/g, ' ').trim();
}

export function containsSensitiveMemoryContent(content: string): boolean {
  return /\b(?:password|passwd|passcode|secret|token|api[\s_-]*key|access[\s_-]*token|refresh[\s_-]*token|auth(?:entication)?[\s_-]*token|private[\s_-]*key|ssh[\s_-]*key|credentials?|credit[\s_-]*card|social[\s_-]*security|ssn|bank[\s_-]*account)\b|\bsk-[a-z0-9_-]{16,}\b|\beyj[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+\b|पासवर्ड|टोकन|गुप्त\s+कुंजी|एपीआई\s+कुंजी/i.test(
    content,
  );
}

const memoriesExpression = { $ifNull: ['$memories', []] };
const memoriesSizeExpression = { $size: memoriesExpression };

/** Provides the only database access for user memory records. */
export class MemoryDAO {
  /** Lists all memories owned by a user, newest first. */
  async listMemories(userId: string | Types.ObjectId): Promise<MemoryRecord[]> {
    const account = await UserModel.findById(userId).select('+memories').lean().exec();
    return [...(account?.memories ?? [])].sort(
      (first, second) => second.createdAt.getTime() - first.createdAt.getTime(),
    );
  }

  /** Saves an explicitly confirmed memory in one atomic user-document update. */
  async saveMemoryWithLimit(userId: string | Types.ObjectId, rawContent: string): Promise<SaveMemoryResult> {
    const content = sanitizeMemoryContent(rawContent);
    if (!content || content.length > 200) return { status: 'invalid_content' };
    if (containsSensitiveMemoryContent(content)) return { status: 'sensitive_content' };

    const memory: MemoryRecord = { _id: new mongoose.Types.ObjectId(), content, createdAt: new Date() };
    for (;;) {
      const updated = await UserModel.findOneAndUpdate(
        {
          _id: userId,
          memoryEnabled: { $ne: false },
          'memories.content': { $ne: content },
          $expr: { $lt: [memoriesSizeExpression, MAX_MEMORIES_PER_USER] },
        },
        [
          {
            $set: {
              // A fact starting with "$" must never be evaluated as a MongoDB field path.
              memories: { $concatArrays: [memoriesExpression, { $literal: [memory] }] },
              memoryCount: { $add: [memoriesSizeExpression, 1] },
            },
          },
        ],
        { new: true },
      )
        .select('_id')
        .lean()
        .exec();

      if (updated) return { status: 'saved', memory };

      const account = await UserModel.findById(userId).select('+memories memoryEnabled').lean().exec();
      if (!account) throw new Error('User account not found while saving memory.');
      if (account.memoryEnabled === false) return { status: 'disabled' };
      if (account.memories?.some((item) => item.content === content)) return { status: 'duplicate' };
      if ((account.memories?.length ?? 0) >= MAX_MEMORIES_PER_USER) return { status: 'limit_reached' };
    }
  }

  /** Deletes one owned memory and derives the count from the same array update. */
  async deleteMemory(userId: string | Types.ObjectId, memoryId: string | Types.ObjectId) {
    const normalizedMemoryId =
      typeof memoryId === 'string' ? new mongoose.Types.ObjectId(memoryId) : memoryId;
    const previous = await UserModel.findOneAndUpdate(
      { _id: userId, 'memories._id': memoryId },
      [
        {
          $set: {
            memories: {
              $filter: {
                input: memoriesExpression,
                as: 'memory',
                cond: { $ne: ['$$memory._id', normalizedMemoryId] },
              },
            },
            memoryCount: { $subtract: [memoriesSizeExpression, 1] },
          },
        },
      ],
      { new: false },
    )
      .select('+memories')
      .lean()
      .exec();
    return (
      previous?.memories?.find((memory) => memory._id.toString() === normalizedMemoryId.toString()) ?? null
    );
  }

  /** Clears records and count in one atomic update. */
  async deleteAllMemories(userId: string | Types.ObjectId): Promise<number> {
    const previous = await UserModel.findByIdAndUpdate(userId, [{ $set: { memories: [], memoryCount: 0 } }], {
      new: false,
    })
      .select('+memories')
      .lean()
      .exec();
    return previous?.memories?.length ?? 0;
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
