import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertSafeToSeed, seedDemoData } from './seed.js';
import { demoChats } from './seedData.js';
import { ChatModel } from '../models/chat.model.js';
import { MessageModel } from '../models/message.model.js';
import { UserModel } from '../models/user.model.js';

let mongo: MongoMemoryServer;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

beforeEach(async () => {
  await Promise.all([
    UserModel.deleteMany({}),
    ChatModel.deleteMany({}),
    MessageModel.deleteMany({}),
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

describe('seed script', () => {
  it('defines at least 25 fixed chats and includes the requested content', async () => {
    expect(demoChats.length).toBeGreaterThanOrEqual(25);
    expect(Math.max(...demoChats.map((chat) => chat.messages.length))).toBeGreaterThanOrEqual(100);

    const allContent = demoChats.flatMap((chat) => chat.messages.map((message) => message.content)).join('\n');
    expect(allContent).toContain('```');
    expect(allContent).toContain('| Topic | Example |');
    expect(allContent).toContain('नमस्ते');
    expect(allContent).toContain('pneumonoultramicroscopicsilicovolcanoconiosis');

    await seedDemoData();

    const user = await UserModel.findOne({ email: 'demo@quietchat.local' }).exec();
    expect(user).not.toBeNull();

    const chats = await ChatModel.find({ userId: user?._id }).exec();
    expect(chats).toHaveLength(demoChats.length);

    const messages = await MessageModel.find({ userId: user?._id }).exec();
    expect(messages.length).toBeGreaterThanOrEqual(100);
    expect(messages.some((message) => message.toolsUsed.includes('calculator'))).toBe(true);
    expect(messages.some((message) => message.usage !== undefined)).toBe(true);

    const dates = chats.map((chat) => chat.createdAt.getTime());
    expect(Math.max(...dates) - Math.min(...dates)).toBeGreaterThan(58 * 24 * 60 * 60 * 1000);
  });

  it('replaces the demo data on rerun and leaves other users untouched', async () => {
    const otherUser = await UserModel.create({
      name: 'Other User',
      email: 'other@example.com',
      passwordHash: 'already-hashed',
      refreshTokenHash: null,
    });
    const otherChat = await ChatModel.create({ userId: otherUser._id, title: 'Keep me' });
    await MessageModel.create({
      userId: otherUser._id,
      chatId: otherChat._id,
      role: 'user',
      content: 'Keep this message',
    });

    await seedDemoData();
    const firstDemoChatIds = (await ChatModel.find({ userId: await getDemoUserId() }).select('_id')).map((chat) =>
      chat._id.toString(),
    );

    await seedDemoData();
    const demoUserId = await getDemoUserId();
    const secondDemoChatIds = (await ChatModel.find({ userId: demoUserId }).select('_id')).map((chat) =>
      chat._id.toString(),
    );

    expect(secondDemoChatIds).toHaveLength(demoChats.length);
    expect(new Set(secondDemoChatIds)).not.toEqual(new Set(firstDemoChatIds));
    expect(await ChatModel.findById(otherChat._id).exec()).not.toBeNull();
    expect(await MessageModel.findOne({ chatId: otherChat._id, content: 'Keep this message' }).exec()).not.toBeNull();
  });

  it('refuses to overwrite an existing non-demo account with the demo email', async () => {
    const user = await UserModel.create({
      name: 'Existing User', email: 'demo@quietchat.local', passwordHash: 'already-hashed',
    });
    const chat = await ChatModel.create({ userId: user._id, title: 'Keep me' });
    await MessageModel.create({ userId: user._id, chatId: chat._id, role: 'user', content: 'Keep this' });

    await expect(seedDemoData()).rejects.toThrow(/existing account/i);
    expect(await ChatModel.findById(chat._id)).not.toBeNull();
    expect(await MessageModel.findOne({ chatId: chat._id, content: 'Keep this' })).not.toBeNull();
  });

  it('rejects production even with --force-remote', () => {
    expect(() =>
      assertSafeToSeed({
        nodeEnv: 'production',
        mongoUri: 'mongodb://remote.example.com/app',
        forceRemote: true,
      }),
    ).toThrow(/production/i);
  });

  it('rejects remote MongoDB hosts without --force-remote', () => {
    expect(() =>
      assertSafeToSeed({
        nodeEnv: 'development',
        mongoUri: 'mongodb://db.example.com/app',
        forceRemote: false,
      }),
    ).toThrow(/remote/i);
  });

  it('allows local hosts and explicitly forced remote hosts outside production', () => {
    for (const host of ['localhost', '127.0.0.1', 'mongo']) {
      expect(() =>
        assertSafeToSeed({
          nodeEnv: 'development',
          mongoUri: `mongodb://${host}:27017/app`,
          forceRemote: false,
        }),
      ).not.toThrow();
    }

    expect(() =>
      assertSafeToSeed({
        nodeEnv: 'development',
        mongoUri: 'mongodb://db.example.com/app',
        forceRemote: true,
      }),
    ).not.toThrow();
  });
});

async function getDemoUserId() {
  const user = await UserModel.findOne({ email: 'demo@quietchat.local' }).exec();
  if (!user) throw new Error('Demo user was not created');
  return user._id;
}