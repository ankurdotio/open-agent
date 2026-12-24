import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { MemoryDAO, MAX_MEMORIES_PER_USER } from './memory.dao.js';
import { MemoryModel } from '../models/memory.model.js';
import { UserModel } from '../models/user.model.js';

let mongo: MongoMemoryReplSet;
const dao = new MemoryDAO();

async function createUser(memoryEnabled = true) {
  return UserModel.create({
    name: 'Memory Test',
    email: `${new mongoose.Types.ObjectId()}@example.com`,
    refreshTokenHash: null,
    memoryEnabled,
  });
}

async function expectConsistent(userId: mongoose.Types.ObjectId) {
  const [user, count] = await Promise.all([
    UserModel.findById(userId).select('+memoryCount').lean().exec(),
    MemoryModel.countDocuments({ userId }).exec(),
  ]);
  expect(user?.memoryCount).toBe(count);
}

describe('MemoryDAO atomic persistence', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri());
    await Promise.all([MemoryModel.init(), UserModel.init()]);
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await Promise.all([MemoryModel.deleteMany({}), UserModel.deleteMany({})]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo.stop();
  });

  it('keeps the count correct for concurrent saves, duplicates, and limit checks', async () => {
    const user = await createUser();
    const results = await Promise.all(
      Array.from({ length: MAX_MEMORIES_PER_USER + 8 }, (_, index) =>
        dao.saveMemoryWithLimit(user._id, `fact ${index}`),
      ),
    );

    expect(results.filter((result) => result.status === 'saved')).toHaveLength(MAX_MEMORIES_PER_USER);
    expect(results.filter((result) => result.status === 'limit_reached')).toHaveLength(8);
    await expectConsistent(user._id);

    await dao.deleteAllMemories(user._id);
    const duplicateResults = await Promise.all([
      dao.saveMemoryWithLimit(user._id, 'same fact'),
      dao.saveMemoryWithLimit(user._id, 'same fact'),
    ]);
    expect(duplicateResults.filter((result) => result.status === 'saved')).toHaveLength(1);
    expect(duplicateResults.filter((result) => result.status === 'duplicate')).toHaveLength(1);
    await expectConsistent(user._id);
  });

  it('keeps count and records consistent when save races delete-all', async () => {
    const user = await createUser();
    await Promise.all(
      Array.from({ length: 12 }, (_, index) => dao.saveMemoryWithLimit(user._id, `initial ${index}`)),
    );
    await Promise.all([
      ...Array.from({ length: 20 }, (_, index) => dao.saveMemoryWithLimit(user._id, `racing ${index}`)),
      dao.deleteAllMemories(user._id),
    ]);
    await expectConsistent(user._id);
  });

  it('rolls back the count reservation when record insertion fails', async () => {
    const user = await createUser();
    vi.spyOn(MemoryModel, 'create').mockRejectedValueOnce(new Error('simulated insert failure'));

    await expect(dao.saveMemoryWithLimit(user._id, 'will fail')).rejects.toThrow('simulated insert failure');
    await expectConsistent(user._id);
    expect(await MemoryModel.countDocuments({ userId: user._id })).toBe(0);
  });

  it('does not save when memory is disabled in the database', async () => {
    const user = await createUser(false);
    expect(await dao.saveMemoryWithLimit(user._id, 'not saved')).toEqual({ status: 'disabled' });
    await expectConsistent(user._id);
  });
});
