import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  FlashcardModel,
  FlashcardQuotaModel,
  MAX_FLASHCARDS_PER_USER,
} from '../models/flashcard.model.js';
import { FlashcardDAO } from './flashcard.dao.js';

let mongoServer: MongoMemoryReplSet;
const dao = new FlashcardDAO();
const sampleCard = { front: 'Question', back: 'Answer' };

beforeAll(async () => {
  mongoServer = await MongoMemoryReplSet.create({
    instanceOpts: [{ launchTimeout: 30_000 }],
    replSet: { count: 1 },
  });
  await mongoose.connect(mongoServer.getUri());
  await Promise.all([FlashcardModel.init(), FlashcardQuotaModel.init()]);
}, 60_000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  await Promise.all([FlashcardModel.deleteMany({}), FlashcardQuotaModel.deleteMany({})]);
});

describe('FlashcardDAO', () => {
  it('enforces the per-user card cap and keeps other users independent', async () => {
    const userId = new Types.ObjectId().toString();
    const otherUserId = new Types.ObjectId().toString();
    await FlashcardModel.insertMany(
      Array.from({ length: MAX_FLASHCARDS_PER_USER - 1 }, (_, index) => ({
        userId,
        front: `Existing question ${index}`,
        back: 'Existing answer',
        dueAt: new Date(),
      })),
    );
    await FlashcardQuotaModel.create({ userId, count: MAX_FLASHCARDS_PER_USER - 1 });

    expect(await dao.createForUser(userId, [sampleCard])).toHaveLength(1);
    expect(await dao.createForUser(userId, [sampleCard])).toBeNull();
    expect(await dao.createForUser(otherUserId, [sampleCard])).toHaveLength(1);
    expect(await FlashcardModel.countDocuments({ userId }).exec()).toBe(MAX_FLASHCARDS_PER_USER);
    expect(await FlashcardModel.countDocuments({ userId: otherUserId }).exec()).toBe(1);
    expect((await FlashcardQuotaModel.findOne({ userId }).exec())?.count).toBe(MAX_FLASHCARDS_PER_USER);
    expect((await FlashcardQuotaModel.findOne({ userId: otherUserId }).exec())?.count).toBe(1);
  });

  it('allows only the remaining capacity during concurrent creates at the limit', async () => {
    const userId = new Types.ObjectId().toString();
    await FlashcardModel.insertMany(
      Array.from({ length: MAX_FLASHCARDS_PER_USER - 1 }, (_, index) => ({
        userId,
        front: `Existing question ${index}`,
        back: 'Existing answer',
        dueAt: new Date(),
      })),
    );
    await FlashcardQuotaModel.create({ userId, count: MAX_FLASHCARDS_PER_USER - 1 });

    const attempts = await Promise.all(
      Array.from({ length: 20 }, () => dao.createForUser(userId, [sampleCard])),
    );

    expect(attempts.filter(Boolean)).toHaveLength(1);
    const persistedCount = await FlashcardModel.countDocuments({ userId }).exec();
    expect(persistedCount).toBe(MAX_FLASHCARDS_PER_USER);
    expect((await FlashcardQuotaModel.findOne({ userId }).exec())?.count).toBe(MAX_FLASHCARDS_PER_USER);
  });

  it('rolls back quota reservation when card persistence fails validation', async () => {
    const userId = new Types.ObjectId().toString();

    await expect(dao.createForUser(userId, [{ front: '', back: 'Answer' }])).rejects.toThrow();

    expect((await FlashcardQuotaModel.findOne({ userId }).exec())?.count).toBe(0);
    expect(await FlashcardModel.countDocuments({ userId }).exec()).toBe(0);
  });

  it('handles simultaneous first-use quota reservations without duplicate counters', async () => {
    const userId = new Types.ObjectId().toString();
    expect(await FlashcardQuotaModel.countDocuments({ userId }).exec()).toBe(0);

    const attempts = await Promise.all(
      Array.from({ length: 20 }, () => dao.createForUser(userId, [sampleCard])),
    );
    const persistedCount = await FlashcardModel.countDocuments({ userId }).exec();
    const quotas = await FlashcardQuotaModel.find({ userId }).exec();
    const returnedCards = attempts.flatMap((result) => result ?? []);

    expect(attempts).toHaveLength(20);
    expect(attempts.every((result) => result?.length === 1)).toBe(true);
    expect(returnedCards).toHaveLength(20);
    expect(new Set(returnedCards.map((card) => card._id.toString())).size).toBe(20);
    expect(persistedCount).toBe(20);
    expect(persistedCount).toBeLessThanOrEqual(MAX_FLASHCARDS_PER_USER);
    expect(quotas).toHaveLength(1);
    expect(quotas[0]?.count).toBe(20);
    expect(quotas[0]?.count).toBe(persistedCount);
  });

  it('returns due cards in due-date order and excludes future cards and other owners', async () => {
    const userId = new Types.ObjectId().toString();
    const otherUserId = new Types.ObjectId().toString();
    const now = new Date('2027-01-01T00:00:00.000Z');
    const created = await dao.createForUser(userId, [
      { front: 'Later due', back: 'Answer' },
      { front: 'Earlier due', back: 'Answer' },
      { front: 'Future', back: 'Answer' },
    ], now);
    await dao.createForUser(otherUserId, [sampleCard], new Date(now.getTime() - 10_000));
    expect(created).not.toBeNull();

    await FlashcardModel.updateOne(
      { _id: created![0]!._id, userId },
      { $set: { dueAt: new Date(now.getTime() - 1_000) } },
    ).exec();
    await FlashcardModel.updateOne(
      { _id: created![1]!._id, userId },
      { $set: { dueAt: new Date(now.getTime() - 2_000) } },
    ).exec();
    await FlashcardModel.updateOne(
      { _id: created![2]!._id, userId },
      { $set: { dueAt: new Date(now.getTime() + 1_000) } },
    ).exec();

    const due = await dao.listDueForUser(userId, now);
    expect(due.map((card) => card.front)).toEqual(['Earlier due', 'Later due']);
  });

  it('scopes reads, edits, deletes, and reviews to the card owner', async () => {
    const ownerId = new Types.ObjectId().toString();
    const otherUserId = new Types.ObjectId().toString();
    const [card] = (await dao.createForUser(ownerId, [sampleCard]))!;
    const cardId = card!._id.toString();

    expect(await dao.findByIdForUser(cardId, otherUserId)).toBeNull();
    expect(await dao.updateForUser(cardId, otherUserId, { front: 'Changed' })).toBeNull();
    expect(await dao.deleteForUser(cardId, otherUserId)).toBeNull();
    expect(await dao.reviewForUser(cardId, otherUserId, 0, 'good')).toEqual({ kind: 'not_found' });
    expect((await dao.findByIdForUser(cardId, ownerId))?.front).toBe('Question');
  });

  it('allows only one concurrent review for an expected card version', async () => {
    const userId = new Types.ObjectId().toString();
    const [card] = (await dao.createForUser(userId, [sampleCard]))!;
    const reviewedAt = new Date('2027-01-01T00:00:00.000Z');

    const results = await Promise.all([
      dao.reviewForUser(card!._id.toString(), userId, 0, 'good', reviewedAt),
      dao.reviewForUser(card!._id.toString(), userId, 0, 'again', reviewedAt),
    ]);

    expect(results.map((result) => result.kind).sort()).toEqual(['stale', 'updated']);
    const saved = await dao.findByIdForUser(card!._id.toString(), userId);
    expect(saved?.reviewCount).toBe(1);
    expect(saved?.version).toBe(1);
  });

  it('rejects a stale version without changing the saved schedule', async () => {
    const userId = new Types.ObjectId().toString();
    const [card] = (await dao.createForUser(userId, [sampleCard]))!;
    await dao.reviewForUser(card!._id.toString(), userId, 0, 'good');
    const current = await dao.findByIdForUser(card!._id.toString(), userId);

    const stale = await dao.reviewForUser(card!._id.toString(), userId, 0, 'easy');
    const after = await dao.findByIdForUser(card!._id.toString(), userId);

    expect(stale).toEqual({ kind: 'stale' });
    expect(after?.reviewCount).toBe(current?.reviewCount);
    expect(after?.dueAt).toEqual(current?.dueAt);
    expect(after?.version).toBe(current?.version);
  });

  it('releases quota after an owned card is deleted', async () => {
    const userId = new Types.ObjectId().toString();
    const [card] = (await dao.createForUser(userId, [sampleCard]))!;

    expect(await dao.deleteForUser(card!._id.toString(), userId)).not.toBeNull();
    expect((await FlashcardQuotaModel.findOne({ userId }).exec())?.count).toBe(0);
    expect(await FlashcardModel.countDocuments({ userId }).exec()).toBe(0);
  });

  it('rolls back card deletion when its quota decrement cannot be applied', async () => {
    const userId = new Types.ObjectId().toString();
    const [card] = (await dao.createForUser(userId, [sampleCard]))!;
    await FlashcardQuotaModel.updateOne({ userId }, { $set: { count: 0 } }).exec();

    await expect(dao.deleteForUser(card!._id.toString(), userId)).rejects.toThrow(
      'Flashcard quota counter is inconsistent',
    );

    expect(await FlashcardModel.exists({ _id: card!._id, userId }).exec()).not.toBeNull();
    expect((await FlashcardQuotaModel.findOne({ userId }).exec())?.count).toBe(0);
  });
});
