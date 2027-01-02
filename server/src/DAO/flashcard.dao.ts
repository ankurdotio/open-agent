import mongoose, { Types } from 'mongoose';
import {
  FlashcardModel,
  FlashcardQuotaModel,
  MAX_FLASHCARDS_PER_USER,
} from '../models/flashcard.model.js';
import type { FlashcardContent } from '../models/flashcard.model.js';
import { scheduleReview } from '../utils/reviewSchedule.js';
import type { ReviewRating } from '../utils/reviewSchedule.js';

function isDuplicateKey(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 11000;
}

export type FlashcardReviewResult =
  | { kind: 'updated'; card: NonNullable<Awaited<ReturnType<typeof FlashcardModel.findById>>> }
  | { kind: 'stale' }
  | { kind: 'not_found' };

/** Persists cards only under their authenticated owner and performs review updates atomically. */
export class FlashcardDAO {
  /** Creates a batch and reserves its capacity in the same MongoDB transaction. */
  async createForUser(userId: string, cards: readonly FlashcardContent[], now = new Date()) {
    if (cards.length === 0 || cards.length > 10) throw new RangeError('Flashcard batch must contain 1 to 10 cards');
    await this.ensureQuotaExists(userId);

    const ids = cards.map(() => new Types.ObjectId());
    const session = await mongoose.startSession();
    try {
      const created = await session.withTransaction(async () => {
        const quota = await FlashcardQuotaModel.findOneAndUpdate(
          { userId, count: { $lte: MAX_FLASHCARDS_PER_USER - cards.length } },
          { $inc: { count: cards.length } },
          { new: true, session },
        ).exec();
        if (!quota) return null;

        return FlashcardModel.insertMany(
          cards.map((card, index) => ({
            _id: ids[index],
            userId,
            front: card.front,
            back: card.back,
            dueAt: now,
            reviewCount: 0,
            repetitions: 0,
            intervalDays: 0,
            easeFactor: 2.5,
            version: 0,
          })),
          { session },
        );
      });
      return created ?? null;
    } finally {
      await session.endSession();
    }
  }

  /** Lists all saved cards for one owner, bounded by the per-user card limit. */
  async listForUser(userId: string) {
    return FlashcardModel.find({ userId }).sort({ createdAt: -1, _id: -1 }).limit(MAX_FLASHCARDS_PER_USER).exec();
  }

  /** Lists a deterministic, bounded batch of due cards for one owner. */
  async listDueForUser(userId: string, now = new Date(), limit = 100) {
    return FlashcardModel.find({ userId, dueAt: { $lte: now } })
      .sort({ dueAt: 1, _id: 1 })
      .limit(limit)
      .exec();
  }

  /** Finds a card only when it belongs to the supplied user. */
  async findByIdForUser(cardId: string, userId: string) {
    return FlashcardModel.findOne({ _id: cardId, userId }).exec();
  }

  /** Edits an owned card and advances its version so outstanding reviews become stale. */
  async updateForUser(cardId: string, userId: string, content: Partial<FlashcardContent>) {
    return FlashcardModel.findOneAndUpdate(
      { _id: cardId, userId },
      { $set: content, $inc: { version: 1 } },
      { new: true, runValidators: true },
    ).exec();
  }

  /** Deletes an owned card and decrements its quota in the same transaction. */
  async deleteForUser(cardId: string, userId: string) {
    const session = await mongoose.startSession();
    try {
      const deleted = await session.withTransaction(async () => {
        const card = await FlashcardModel.findOneAndDelete({ _id: cardId, userId }).session(session).exec();
        if (!card) return null;

        const quota = await FlashcardQuotaModel.findOneAndUpdate(
          { userId, count: { $gte: 1 } },
          { $inc: { count: -1 } },
          { new: true, session },
        ).exec();
        if (!quota) throw new Error('Flashcard quota counter is inconsistent');
        return card;
      });
      return deleted ?? null;
    } finally {
      await session.endSession();
    }
  }

  /**
   * Computes a review from the current persisted state, then compare-and-swaps by owner,
   * identifier, and version so concurrent submissions can update the schedule only once.
   */
  async reviewForUser(
    cardId: string,
    userId: string,
    expectedVersion: number,
    rating: ReviewRating,
    reviewedAt = new Date(),
  ): Promise<FlashcardReviewResult> {
    const current = await FlashcardModel.findOne({ _id: cardId, userId }).exec();
    if (!current) return { kind: 'not_found' };
    if (current.version !== expectedVersion) return { kind: 'stale' };

    const schedule = scheduleReview(
      {
        reviewCount: current.reviewCount,
        repetitions: current.repetitions,
        intervalDays: current.intervalDays,
        easeFactor: current.easeFactor,
      },
      rating,
      reviewedAt,
    );
    const card = await FlashcardModel.findOneAndUpdate(
      { _id: cardId, userId, version: expectedVersion },
      {
        $set: {
          reviewCount: schedule.reviewCount,
          repetitions: schedule.repetitions,
          intervalDays: schedule.intervalDays,
          easeFactor: schedule.easeFactor,
          dueAt: schedule.dueAt,
          lastReviewedAt: schedule.lastReviewedAt,
        },
        $inc: { version: 1 },
      },
      { new: true, runValidators: true },
    ).exec();

    if (card) return { kind: 'updated', card };
    const stillOwned = await FlashcardModel.exists({ _id: cardId, userId }).exec();
    return stillOwned ? { kind: 'stale' } : { kind: 'not_found' };
  }

  /**
   * Creates an empty counter before starting card transactions. Concurrent first-use upserts
   * race on the unique owner index; retrying the duplicate-key loser makes this idempotent.
   */
  private async ensureQuotaExists(userId: string): Promise<void> {
    await FlashcardQuotaModel.init();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await FlashcardQuotaModel.updateOne(
          { userId },
          { $setOnInsert: { count: 0 } },
          { upsert: true },
        ).exec();
        return;
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
      }
    }
    const quota = await FlashcardQuotaModel.findOne({ userId }).exec();
    if (!quota) throw new Error('Unable to initialize flashcard quota after a concurrent create');
  }
}

/** Shared flashcard persistence adapter. */
export const flashcardDAO = new FlashcardDAO();
