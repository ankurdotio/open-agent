import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose, { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MessageModel } from '../models/message.model.js';
import { MessageDAO } from './message.dao.js';

let mongoServer: MongoMemoryServer;
const dao = new MessageDAO();

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  await MessageModel.syncIndexes();
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await MessageModel.deleteMany({});
});

describe('MessageDAO deterministic ordering', () => {
  it('defines the compound index covering chatId, createdAt, and _id', async () => {
    const indexes = await MessageModel.collection.indexes();
    const hasOrderingIndex = indexes.some(
      (index) => index.key.chatId === 1 && index.key.createdAt === 1 && index.key._id === 1,
    );
    expect(hasOrderingIndex).toBe(true);
  });

  it('orders same-millisecond messages deterministically by _id', async () => {
    const chatId = new Types.ObjectId();
    const userId = new Types.ObjectId();
    const sameTime = new Date('2026-01-01T00:00:00.000Z');
    const id1 = new Types.ObjectId('650000000000000000000001');
    const id2 = new Types.ObjectId('650000000000000000000002');
    const id3 = new Types.ObjectId('650000000000000000000003');
    const id4 = new Types.ObjectId('650000000000000000000004');

    // Insert out of _id order with the exact same createdAt timestamp.
    await MessageModel.collection.insertMany([
      {
        _id: id3,
        chatId,
        userId,
        role: 'user',
        content: 'm3',
        toolsUsed: [],
        createdAt: sameTime,
        updatedAt: sameTime,
      },
      {
        _id: id1,
        chatId,
        userId,
        role: 'user',
        content: 'm1',
        toolsUsed: [],
        createdAt: sameTime,
        updatedAt: sameTime,
      },
      {
        _id: id4,
        chatId,
        userId,
        role: 'assistant',
        content: 'm4',
        toolsUsed: [],
        createdAt: sameTime,
        updatedAt: sameTime,
      },
      {
        _id: id2,
        chatId,
        userId,
        role: 'assistant',
        content: 'm2',
        toolsUsed: [],
        createdAt: sameTime,
        updatedAt: sameTime,
      },
    ]);

    const all = await dao.listByChat(chatId.toString());
    expect(all.map((m) => m.content)).toEqual(['m1', 'm2', 'm3', 'm4']);

    const recent = await dao.findRecentForChat(chatId.toString(), 2);
    expect(recent.map((m) => m.content)).toEqual(['m3', 'm4']);

    const afterFirst = await dao.listAfter(
      chatId.toString(),
      { id: id1.toString(), createdAt: sameTime },
      10,
    );
    expect(afterFirst.map((m) => m.content)).toEqual(['m2', 'm3', 'm4']);

    const firstUser = await dao.findFirstUserMessage(chatId.toString());
    expect(firstUser?.content).toBe('m1');
  });

  it('defines the compound index covering userId and createdAt', async () => {
    const indexes = await MessageModel.collection.indexes();

    const hasUsageIndex = indexes.some((index) => index.key.userId === 1 && index.key.createdAt === 1);

    expect(hasUsageIndex).toBe(true);
  });
});

describe('MessageDAO usage summary', () => {
  it('calculates message, answer, and token totals for one user', async () => {
    const userId = new Types.ObjectId();
    const chatId = new Types.ObjectId();

    const date = new Date('2026-12-31T10:00:00.000Z');

    await MessageModel.create([
      {
        chatId,
        userId,
        role: 'user',
        content: 'Hello',
        createdAt: date,
      },
      {
        chatId,
        userId,
        role: 'assistant',
        content: 'Hi there',
        toolsUsed: ['web_search'],
        usage: {
          inputTokens: 100,
          outputTokens: 50,
        },
        createdAt: date,
      },
      {
        chatId,
        userId,
        role: 'assistant',
        content: 'Another answer',
        toolsUsed: ['calculator'],
        usage: {
          inputTokens: 200,
          outputTokens: 100,
        },
        createdAt: date,
      },
    ]);

    const summary = await dao.getUsageSummary(
      userId.toString(),
      new Date('2026-12-31T00:00:00.000Z'),
      new Date('2027-01-01T00:00:00.000Z'),
      'UTC',
      ['2026-12-31'],
    );

    expect(summary.messagesSent).toBe(1);
    expect(summary.answers).toBe(2);
    expect(summary.inputTokens).toBe(300);
    expect(summary.outputTokens).toBe(150);
    expect(summary.hasEstimatedTokens).toBe(false);
    expect(summary.topTools).toEqual([
      { name: 'calculator', count: 1 },
      { name: 'web_search', count: 1 },
    ]);
  });

  it('counts missing token data as zero', async () => {
    const date = new Date('2026-12-31T10:00:00.000Z');
    const userId = new Types.ObjectId();
    const chatId = new Types.ObjectId();

    await MessageModel.create([
      {
        chatId,
        userId,
        role: 'user',
        content: 'Hello',
        createdAt: date,
      },
      {
        chatId,
        userId,
        role: 'assistant',
        content: 'Hello there',
        toolsUsed: [],
        createdAt: date,
      },
    ]);

    const summary = await dao.getUsageSummary(
      userId.toString(),
      new Date('2026-12-31T00:00:00.000Z'),
      new Date('2027-01-01T00:00:00.000Z'),
      'UTC',
      ['2026-12-31'],
    );

    expect(summary.messagesSent).toBe(1);
    expect(summary.answers).toBe(1);
    expect(summary.inputTokens).toBe(0);
    expect(summary.outputTokens).toBe(0);
    expect(summary.hasEstimatedTokens).toBe(false);
  });

  it('includes days with zero activity', async () => {
    const userId = new Types.ObjectId();

    const summary = await dao.getUsageSummary(
      userId.toString(),
      new Date('2026-12-29T00:00:00.000Z'),
      new Date('2027-01-01T00:00:00.000Z'),
      'UTC',
      ['2026-12-29', '2026-12-30', '2026-12-31'],
    );

    expect(summary.daily).toEqual([
      {
        date: '2026-12-29',
        messagesSent: 0,
        answers: 0,
        inputTokens: 0,
        outputTokens: 0,
      },
      {
        date: '2026-12-30',
        messagesSent: 0,
        answers: 0,
        inputTokens: 0,
        outputTokens: 0,
      },
      {
        date: '2026-12-31',
        messagesSent: 0,
        answers: 0,
        inputTokens: 0,
        outputTokens: 0,
      },
    ]);
  });

  it('returns usage statistics only for the requested user', async () => {
    const userId = new Types.ObjectId();
    const anotherUserId = new Types.ObjectId();
    const chatId = new Types.ObjectId();
    const date = new Date('2026-12-31T10:00:00.000Z');

    await MessageModel.create([
      {
        chatId,
        userId,
        role: 'user',
        content: 'My message',
        createdAt: date,
      },
      {
        chatId,
        userId: anotherUserId,
        role: 'user',
        content: 'Another user message',
        createdAt: date,
      },
    ]);

    const summary = await dao.getUsageSummary(
      userId.toString(),
      new Date('2026-12-31T00:00:00.000Z'),
      new Date('2027-01-01T00:00:00.000Z'),
      'UTC',
      ['2026-12-31'],
    );

    expect(summary.messagesSent).toBe(1);
    expect(summary.answers).toBe(0);
  });

  it('detects when token usage is estimated', async () => {
    const userId = new Types.ObjectId();
    const chatId = new Types.ObjectId();
    const date = new Date('2026-12-31T10:00:00.000Z');

    await MessageModel.create({
      chatId,
      userId,
      role: 'assistant',
      content: 'Estimated answer',
      toolsUsed: [],
      usage: {
        inputTokens: 100,
        outputTokens: 50,
        isEstimated: true,
      },
      createdAt: date,
    });

    const summary = await dao.getUsageSummary(
      userId.toString(),
      new Date('2026-12-31T00:00:00.000Z'),
      new Date('2027-01-01T00:00:00.000Z'),
      'UTC',
      ['2026-12-31'],
    );

    expect(summary.hasEstimatedTokens).toBe(true);
    expect(summary.inputTokens).toBe(100);
    expect(summary.outputTokens).toBe(50);
  });

  it('groups messages by calendar day in the requested timezone', async () => {
    const userId = new Types.ObjectId();
    const chatId = new Types.ObjectId();

    await MessageModel.create([
      {
        chatId,
        userId,
        role: 'user',
        content: 'Last message of December 31 in India',
        createdAt: new Date('2026-12-31T18:29:59.999Z'),
      },
      {
        chatId,
        userId,
        role: 'user',
        content: 'First message of January 1 in India',
        createdAt: new Date('2026-12-31T18:30:00.000Z'),
      },
    ]);

    const summary = await dao.getUsageSummary(
      userId.toString(),
      new Date('2026-12-30T18:30:00.000Z'),
      new Date('2027-01-01T18:30:00.000Z'),
      'Asia/Kolkata',
      ['2026-12-31', '2027-01-01'],
    );

    expect(summary.daily).toEqual([
      {
        date: '2026-12-31',
        messagesSent: 1,
        answers: 0,
        inputTokens: 0,
        outputTokens: 0,
      },
      {
        date: '2027-01-01',
        messagesSent: 1,
        answers: 0,
        inputTokens: 0,
        outputTokens: 0,
      },
    ]);
  });
});
