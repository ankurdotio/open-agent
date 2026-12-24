import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MemoryDAO, MAX_MEMORIES_PER_USER } from './memory.dao.js';
import { UserModel } from '../models/user.model.js';

let mongo: MongoMemoryServer;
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
  const user = await UserModel.findById(userId).select('+memories +memoryCount').lean().exec();
  expect(user?.memoryCount).toBe(user?.memories?.length ?? 0);
  expect(user?.memories?.length ?? 0).toBeLessThanOrEqual(MAX_MEMORIES_PER_USER);
}

describe('MemoryDAO atomic persistence on standalone MongoDB', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    const hello = await mongoose.connection.db!.admin().command({ hello: 1 });
    expect(hello.setName).toBeUndefined();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await UserModel.deleteMany({});
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo.stop();
  });

  it('keeps count and records consistent through concurrent saves, duplicates, and the limit', async () => {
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
    const duplicates = await Promise.all([
      dao.saveMemoryWithLimit(user._id, 'same fact'),
      dao.saveMemoryWithLimit(user._id, 'same fact'),
    ]);
    expect(duplicates.filter((result) => result.status === 'saved')).toHaveLength(1);
    expect(duplicates.filter((result) => result.status === 'duplicate')).toHaveLength(1);
    await expectConsistent(user._id);
  });

  it('keeps count and records consistent when save races delete-all', async () => {
    const user = await createUser();
    await Promise.all(
      Array.from({ length: 12 }, (_, index) => dao.saveMemoryWithLimit(user._id, `initial ${index}`)),
    );
    const racingResults = await Promise.all([
      ...Array.from({ length: 20 }, (_, index) => dao.saveMemoryWithLimit(user._id, `racing ${index}`)),
      dao.deleteAllMemories(user._id),
    ]);
    expect(
      racingResults.slice(0, 20).every((result) => typeof result !== 'number' && result.status === 'saved'),
    ).toBe(true);
    await expectConsistent(user._id);
  });

  it('updates a single deletion and delete-all atomically', async () => {
    const user = await createUser();
    const first = await dao.saveMemoryWithLimit(user._id, 'first');
    await dao.saveMemoryWithLimit(user._id, 'second');
    expect(first.status).toBe('saved');
    if (first.status !== 'saved') return;
    expect((await dao.deleteMemory(user._id, first.memory._id))?.content).toBe('first');
    await expectConsistent(user._id);
    expect(await dao.deleteAllMemories(user._id)).toBe(1);
    await expectConsistent(user._id);
  });

  it('treats missing memoryCount as zero and initializes it atomically', async () => {
    const user = await UserModel.collection.insertOne({
      name: 'Older Account',
      email: 'older-memory-account@example.com',
      refreshTokenHash: null,
    });
    expect(await dao.saveMemoryWithLimit(user.insertedId, 'legacy account memory')).toMatchObject({
      status: 'saved',
    });
    await expectConsistent(user.insertedId);
  });

  it('does not change records or count when memory is disabled', async () => {
    const user = await createUser(false);
    expect(await dao.saveMemoryWithLimit(user._id, 'not saved')).toEqual({ status: 'disabled' });
    await expectConsistent(user._id);
  });

  it('rejects secrets and sanitizes controls before storing', async () => {
    const user = await createUser();
    expect(await dao.saveMemoryWithLimit(user._id, 'my password is correct-horse')).toEqual({
      status: 'sensitive_content',
    });
    expect(await dao.saveMemoryWithLimit(user._id, 'my API key is abc123')).toEqual({
      status: 'sensitive_content',
    });
    expect(await dao.saveMemoryWithLimit(user._id, 'my token is abc123')).toEqual({
      status: 'sensitive_content',
    });
    expect(await dao.saveMemoryWithLimit(user._id, 'मेरा पासवर्ड 12345 है')).toEqual({
      status: 'sensitive_content',
    });
    const saved = await dao.saveMemoryWithLimit(user._id, 'I prefer\nTypeScript');
    expect(saved).toMatchObject({ status: 'saved', memory: { content: 'I prefer TypeScript' } });
    await expectConsistent(user._id);
  });

  it('stores dollar-prefixed text literally and checks it for duplicates', async () => {
    const user = await createUser();
    await dao.saveMemoryWithLimit(user._id, '$email');
    expect(await dao.listMemories(user._id)).toMatchObject([{ content: '$email' }]);
    expect(await dao.saveMemoryWithLimit(user._id, '$email')).toEqual({ status: 'duplicate' });
    await expectConsistent(user._id);
  });

  it('keeps each user isolated', async () => {
    const userA = await createUser();
    const userB = await createUser();
    await dao.saveMemoryWithLimit(userA._id, 'A fact');
    await dao.saveMemoryWithLimit(userB._id, 'B fact');
    expect((await dao.listMemories(userA._id)).map((item) => item.content)).toEqual(['A fact']);
    expect((await dao.listMemories(userB._id)).map((item) => item.content)).toEqual(['B fact']);
  });

  it('does not leave a counter reservation when the atomic update fails', async () => {
    const user = await createUser();
    vi.spyOn(UserModel, 'findOneAndUpdate').mockImplementationOnce(() => {
      throw new Error('simulated update failure');
    });
    await expect(dao.saveMemoryWithLimit(user._id, 'will fail')).rejects.toThrow('simulated update failure');
    await expectConsistent(user._id);
  });
});
