import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from './app.js';
import type { RateLimitStore } from './middleware/apiRateLimit.middleware.js';
import { ChatModel } from './models/chat.model.js';
import { MessageModel } from './models/message.model.js';
import { SHARE_ID_PATTERN, SharedChatModel } from './models/sharedChat.model.js';
import { UserModel } from './models/user.model.js';

let mongo: MongoMemoryServer;
const app = createApp();

async function register(email: string) {
  const response = await request(app).post('/api/auth/register').send({
    name: 'Student',
    email,
    password: 'correct-horse-battery',
  });
  expect(response.status).toBe(201);
  const user = await UserModel.findOne({ email }).exec();
  return { token: response.body.data.accessToken as string, userId: user!.id as string };
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
}

async function createChatWithMessages(userId: string, title = 'Trip plan') {
  const chat = await ChatModel.create({ userId, title });
  await MessageModel.create([
    { chatId: chat.id, userId, role: 'user', content: 'Plan a trip to Dhaka' },
    {
      chatId: chat.id,
      userId,
      role: 'assistant',
      content: 'Here is a plan.',
      toolsUsed: ['web_search'],
      toolSteps: [{ name: 'web_search', input: 'secret-tool-argument' }],
      usage: { inputTokens: 10, outputTokens: 20 },
      sources: [{ title: 'Private source', url: 'https://example.com/private-token' }],
    },
  ]);
  return chat;
}

async function shareChat(token: string, chatId: string) {
  return request(app).post('/api/share').set(auth(token)).send({ chatId });
}

describe('share link API', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    await SharedChatModel.init();
  });

  afterEach(async () => {
    await Promise.all([
      SharedChatModel.deleteMany({}),
      MessageModel.deleteMany({}),
      ChatModel.deleteMany({}),
      UserModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo?.stop();
  });

  it('requires sign-in for owner routes but not the public route', async () => {
    const chatId = new mongoose.Types.ObjectId().toString();
    await request(app).post('/api/share').send({ chatId }).expect(401);
    await request(app).get('/api/share').expect(401);
    await request(app)
      .delete(`/api/share/${'a'.repeat(32)}`)
      .expect(401);
    // A well-formed but unknown public id is a plain 404, no sign-in needed.
    await request(app)
      .get(`/api/shared/${'a'.repeat(32)}`)
      .expect(404);
    await request(app).get('/api/shared/not-a-share-id').expect(400);
  });

  it('creates an unguessable link and serves an allowlisted public snapshot', async () => {
    const { token, userId } = await register('owner@example.com');
    const chat = await createChatWithMessages(userId);

    const created = await shareChat(token, chat.id);
    expect(created.status).toBe(201);
    const share = created.body.data.share;
    expect(share.shareId).toMatch(SHARE_ID_PATTERN);
    expect(share.path).toBe(`/share/${share.shareId}`);
    expect(share.messageCount).toBe(2);

    const list = await request(app).get('/api/share').set(auth(token)).expect(200);
    expect(list.body.data.shares).toHaveLength(1);
    expect(list.body.data.shares[0].shareId).toBe(share.shareId);
    expect(list.body.data.shares[0].messages).toBeUndefined();

    const publicResponse = await request(app).get(`/api/shared/${share.shareId}`).expect(200);
    expect(publicResponse.headers['cache-control']).toBe('no-store');
    const sharedChat = publicResponse.body.data.sharedChat;
    expect(sharedChat.title).toBe('Trip plan');
    expect(sharedChat.messages.map((m: { role: string; content: string }) => [m.role, m.content])).toEqual([
      ['user', 'Plan a trip to Dhaka'],
      ['assistant', 'Here is a plan.'],
    ]);
    expect(sharedChat.messages[0].createdAt).toBeTruthy();
    expect(sharedChat.sharedAt).toBeTruthy();

    // Privacy: nothing internal or private leaks into the public payload.
    const serialized = JSON.stringify(publicResponse.body);
    for (const leaked of [
      'owner@example.com',
      userId,
      chat.id,
      'secret-tool-argument',
      'web_search',
      'private-token',
      'inputTokens',
      share.shareId,
    ]) {
      expect(serialized).not.toContain(leaked);
    }
  });

  it('freezes the snapshot until the owner shares again', async () => {
    const { token, userId } = await register('freeze@example.com');
    const chat = await createChatWithMessages(userId);
    const created = await shareChat(token, chat.id);
    const shareId = created.body.data.share.shareId as string;

    await MessageModel.create({
      chatId: chat.id,
      userId,
      role: 'user',
      content: 'Added after sharing',
    });
    const frozen = await request(app).get(`/api/shared/${shareId}`).expect(200);
    expect(frozen.body.data.sharedChat.messages).toHaveLength(2);

    const reshared = await shareChat(token, chat.id);
    expect(reshared.status).toBe(201);
    expect(reshared.body.data.share.shareId).toBe(shareId);
    expect(reshared.body.data.share.messageCount).toBe(3);
    expect(await SharedChatModel.countDocuments({})).toBe(1);

    const updated = await request(app).get(`/api/shared/${shareId}`).expect(200);
    expect(updated.body.data.sharedChat.messages).toHaveLength(3);
    expect(updated.body.data.sharedChat.messages[2].content).toBe('Added after sharing');
  });

  it("keeps other users out: no sharing, listing or deleting someone else's chat or link", async () => {
    const owner = await register('first@example.com');
    const other = await register('second@example.com');
    const chat = await createChatWithMessages(owner.userId);
    const created = await shareChat(owner.token, chat.id);
    const shareId = created.body.data.share.shareId as string;

    await shareChat(other.token, chat.id).then((res) => expect(res.status).toBe(404));
    const otherList = await request(app).get('/api/share').set(auth(other.token)).expect(200);
    expect(otherList.body.data.shares).toHaveLength(0);
    await request(app).delete(`/api/share/${shareId}`).set(auth(other.token)).expect(404);
    await request(app).get(`/api/shared/${shareId}`).expect(200);
  });

  it('revokes the public link when the link, chat or account is deleted', async () => {
    const { token, userId } = await register('revoke@example.com');
    const chat = await createChatWithMessages(userId);
    const created = await shareChat(token, chat.id);
    const shareId = created.body.data.share.shareId as string;

    await request(app).delete(`/api/share/${shareId}`).set(auth(token)).expect(200);
    const afterDelete = await request(app).get(`/api/shared/${shareId}`).expect(404);
    expect(afterDelete.headers['cache-control']).toBe('no-store');

    const reshared = await shareChat(token, chat.id);
    const secondId = reshared.body.data.share.shareId as string;
    await ChatModel.deleteOne({ _id: chat.id });
    await request(app).get(`/api/shared/${secondId}`).expect(404);
    expect(await SharedChatModel.countDocuments({})).toBe(0);

    const chat2 = await createChatWithMessages(userId, 'Second chat');
    const third = await shareChat(token, chat2.id);
    const thirdId = third.body.data.share.shareId as string;
    await UserModel.deleteOne({ _id: userId });
    await request(app).get(`/api/shared/${thirdId}`).expect(404);
    expect(await SharedChatModel.countDocuments({})).toBe(0);
  });

  it('refuses a snapshot over the size limit instead of omitting messages', async () => {
    const { token, userId } = await register('huge@example.com');
    const chat = await ChatModel.create({ userId, title: 'Huge chat' });
    await MessageModel.create({
      chatId: chat.id,
      userId,
      role: 'user',
      content: 'a'.repeat(1024 * 1024),
    });

    const response = await shareChat(token, chat.id);
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('SHARED_SNAPSHOT_TOO_LARGE');
    expect(await SharedChatModel.countDocuments({})).toBe(0);
  });

  it('rate limits the public route under its own quota', async () => {
    const keys: string[] = [];
    const counts = new Map<string, number>();
    const rateLimitStore: RateLimitStore = {
      increment: async (key) => {
        keys.push(key);
        // Pretend this IP already used its whole shared quota.
        const count = key.startsWith('shared:') ? 61 : (counts.get(key) ?? 0) + 1;
        counts.set(key, count);
        return { count, resetMs: 30_000 };
      },
    };
    const limitedApp = createApp({ rateLimitStore });

    const response = await request(limitedApp).get(`/api/shared/${'b'.repeat(32)}`);
    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('30');
    expect(keys[0]).toMatch(/^shared:/);
  });
});
