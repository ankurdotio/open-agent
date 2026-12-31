import { Schema, model } from 'mongoose';
import type { Types } from 'mongoose';

interface DailyUsageFields {
  userId: Types.ObjectId;
  day: string;
  count: number;
  expiresAt: Date;
}

const dailyUsageSchema = new Schema<DailyUsageFields>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  day: { type: String, required: true },
  count: { type: Number, required: true, default: 0 },
  expiresAt: { type: Date, required: true },
});

// One counter per user per day.
dailyUsageSchema.index({ userId: 1, day: 1 }, { unique: true });
// MongoDB deletes the counter after expiresAt.
dailyUsageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/** Mongoose model counting the messages a user sent on one UTC day. */
export const DailyUsageModel = model('DailyUsage', dailyUsageSchema);