import { DailyUsageModel } from '../models/dailyUsage.model.js';

/** Returns the UTC day as YYYY-MM-DD. */
function utcDay(now: Date) {
  return now.toISOString().slice(0, 10);
}

/** Returns the next midnight UTC, when the limit resets. */
export function nextReset(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

function isDuplicateKey(error: unknown) {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

/** Stores how many messages each user sent per day. */
export class DailyUsageDAO {
  /** Counts one message if the user is below the limit. Returns false when the limit is reached. */
  async consume(userId: string, limit: number, now = new Date()): Promise<boolean> {
    // Make sure the unique index exists before relying on it.
    await DailyUsageModel.init();

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await DailyUsageModel.findOneAndUpdate(
          { userId, day: utcDay(now), count: { $lt: limit } },
          { $inc: { count: 1 }, $setOnInsert: { expiresAt: nextReset(now) } },
          { upsert: true, new: true },
        ).exec();
        return true;
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
      }
    }
    return false;
  }

  /** Returns how many messages the user has sent today. */
  async countToday(userId: string, now = new Date()): Promise<number> {
    const usage = await DailyUsageModel.findOne({ userId, day: utcDay(now) }).exec();
    return usage?.count ?? 0;
  }
}

export const dailyUsageDAO = new DailyUsageDAO();