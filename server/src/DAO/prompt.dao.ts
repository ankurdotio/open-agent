import { MAX_SAVED_PROMPTS, PromptModel } from '../models/prompt.model.js';

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

/** Provides saved prompt persistence scoped to its owner. */
export class PromptDAO {
  /** Lists a user's saved prompts in name order. */
  async listByUser(userId: string) {
    return PromptModel.find({ userId }).sort({ name: 1, _id: 1 }).exec();
  }

  /**
   * Creates a saved prompt if the user still has a free seat.
   *
   * Returns null when the user already has MAX_SAVED_PROMPTS prompts. The
   * unique { userId, slot } index makes this safe under concurrency: two
   * creates racing for the last seat cannot both win, because only one can
   * take that slot. The loser retries, finds no free seat, and gets null.
   * A duplicate-name error is rethrown for the controller to map to 409.
   */
  async createWithinLimit(userId: string, name: string, text: string) {
    for (;;) {
      const existing = await PromptModel.find({ userId }).select('slot').lean().exec();
      if (existing.length >= MAX_SAVED_PROMPTS) return null;

      const taken = new Set(existing.map((prompt) => prompt.slot));
      let slot = 0;
      while (slot < MAX_SAVED_PROMPTS && taken.has(slot)) slot += 1;
      // Every seat is taken even though the count is below the limit. This
      // can only happen with rows written outside this DAO; treat the user
      // as full rather than guessing a seat.
      if (slot >= MAX_SAVED_PROMPTS) return null;

      try {
        return await PromptModel.create({ userId, name, text, slot });
      } catch (error) {
        if (!isDuplicateKeyError(error)) throw error;
        // Either the name or the seat was taken by a concurrent create.
        // If the name now exists, that is a real name conflict. Otherwise
        // we only lost the seat, so look for the next free one.
        const nameTaken = await PromptModel.exists({ userId, name }).exec();
        if (nameTaken) throw error;
      }
    }
  }

  /** Updates a prompt only when it belongs to the supplied user. */
  async updateForUser(promptId: string, userId: string, name: string, text: string) {
    return PromptModel.findOneAndUpdate(
      { _id: promptId, userId },
      { $set: { name, text } },
      { new: true, runValidators: true },
    ).exec();
  }

  /** Deletes a prompt only when it belongs to the supplied user. */
  async deleteForUser(promptId: string, userId: string) {
    return PromptModel.findOneAndDelete({ _id: promptId, userId }).exec();
  }
}

/** Shared saved prompt persistence adapter. */
export const promptDAO = new PromptDAO();
