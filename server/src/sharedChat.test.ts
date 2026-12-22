
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from './app.js';
import { ChatModel } from './models/chat.model.js';
import { MessageModel } from './models/message.model.js';
import { SharedChatModel } from './models/sharedChat.model.js';
import { UserModel } from './models/user.model.js';

let mongo: MongoMemoryServer;

async function register(app: ReturnType<typeof createApp>, email: string) {
  const response = await request(app).post('/api/auth/register').send({
    name: 'Student',
    email,
    password: 'valid-pass-123',
  });

  return response.body.data.accessToken as string;
}

async function createConversation(email: string) {
  const user = await UserModel.findOne({ email });
  const chat = await ChatModel.create({
    userId: user!._id,
    title: 'A Shared Conversation',
  });

  const firstMessageTime = new Date('2026-01-01T10:00:00.000Z');
  const secondMessageTime = new Date('2026-01-01T10:00:01.000Z');

  await MessageModel.create([
    {
      chatId: chat._id,
      userId: user!._id,
      role: 'user',
      content: 'Explain JavaScript closures.',
      toolsUsed: [],
      createdAt: firstMessageTime,
      updatedAt: firstMessageTime,
    },
    {
      chatId: chat._id,
      userId: user!._id,
      role: 'assistant',
      content: 'A closure is a function with access to its outer scope.',
      toolsUsed: [],
      createdAt: secondMessageTime,
      updatedAt: secondMessageTime,
    },
  ]);

  return chat;
}

describe('shared conversations API', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
  });

  afterEach(async () => {
    await Promise.all([
      SharedChatModel.deleteMany({}),
      ChatModel.deleteMany({}),
      MessageModel.deleteMany({}),
      UserModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo.stop();
  });

  it('requires authentication for creating, listing, and deleting shares', async () => {
    const app = createApp();

    const create = await request(app).post(
      '/api/shared/conversation/507f1f77bcf86cd799439011',
    );
    const list = await request(app).get('/api/shared');
    const remove = await request(app).delete(`/api/shared/${'a'.repeat(64)}`);

    expect(create.status).toBe(401);
    expect(list.status).toBe(401);
    expect(remove.status).toBe(401);
  });

  it('creates a public snapshot without exposing private account or conversation data', async () => {
    const app = createApp();
    const token = await register(app, 'share-owner@example.com');
    const chat = await createConversation('share-owner@example.com');

    const create = await request(app)
      .post(`/api/shared/conversation/${chat._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(create.status).toBe(200);
    expect(create.body.data.shareId).toMatch(/^[a-f0-9]{64}$/);

    const shareId = create.body.data.shareId;
    const publicResponse = await request(app).get(`/api/shared/${shareId}`);

    expect(publicResponse.status).toBe(200);
    expect(publicResponse.headers['cache-control']).toBe('no-store');
    expect(publicResponse.body.data).toEqual({
      title: 'A Shared Conversation',
      messages: [
        expect.objectContaining({
          role: 'user',
          content: 'Explain JavaScript closures.',
        }),
        expect.objectContaining({
          role: 'assistant',
          content: 'A closure is a function with access to its outer scope.',
        }),
      ],
    });

    const publicData = JSON.stringify(publicResponse.body.data);

    expect(publicData).not.toContain('share-owner@example.com');
    expect(publicResponse.body.data).not.toHaveProperty('userId');
    expect(publicResponse.body.data).not.toHaveProperty('chatId');

    for (const message of publicResponse.body.data.messages) {
      expect(Object.keys(message).sort()).toEqual(['content', 'createdAt', 'role']);
    }
  });

  it('updates an existing share snapshot when the owner shares the conversation again', async () => {
    const app = createApp();
    const token = await register(app, 'share-update@example.com');
    const chat = await createConversation('share-update@example.com');

    const firstShare = await request(app)
      .post(`/api/shared/conversation/${chat._id}`)
      .set('Authorization', `Bearer ${token}`);

    await MessageModel.create({
      chatId: chat._id,
      userId: chat.userId,
      role: 'user',
      content: 'This message was added later.',
      toolsUsed: [],
    });

    const secondShare = await request(app)
      .post(`/api/shared/conversation/${chat._id}`)
      .set('Authorization', `Bearer ${token}`);

    const publicResponse = await request(app).get(
      `/api/shared/${firstShare.body.data.shareId}`,
    );

    expect(secondShare.body.data.shareId).toBe(firstShare.body.data.shareId);
    expect(publicResponse.body.data.messages).toHaveLength(3);
    expect(publicResponse.body.data.messages[2].content).toBe(
      'This message was added later.',
    );
  });

  it('does not allow another user to delete an existing share', async () => {
    const app = createApp();
    const ownerToken = await register(app, 'share-delete-owner@example.com');
    const otherToken = await register(app, 'share-delete-other@example.com');
    const chat = await createConversation('share-delete-owner@example.com');

    const create = await request(app)
      .post(`/api/shared/conversation/${chat._id}`)
      .set('Authorization', `Bearer ${ownerToken}`);

    const shareId = create.body.data.shareId;

    const remove = await request(app)
      .delete(`/api/shared/${shareId}`)
      .set('Authorization', `Bearer ${otherToken}`);

    expect(remove.status).toBe(404);

    const stillPublic = await request(app).get(`/api/shared/${shareId}`);
    expect(stillPublic.status).toBe(200);
  });

  it('returns 404 after the source conversation is deleted', async () => {
    const app = createApp();
    const token = await register(app, 'share-source-delete@example.com');
    const chat = await createConversation('share-source-delete@example.com');

    const create = await request(app)
      .post(`/api/shared/conversation/${chat._id}`)
      .set('Authorization', `Bearer ${token}`);

    await ChatModel.deleteOne({ _id: chat._id });

    const publicResponse = await request(app).get(
      `/api/shared/${create.body.data.shareId}`,
    );

    expect(publicResponse.status).toBe(404);
    expect(publicResponse.headers['cache-control']).toBe('no-store');
  });

  it('returns 404 after the owner account is deleted', async () => {
    const app = createApp();
    const token = await register(app, 'share-account-delete@example.com');
    const chat = await createConversation('share-account-delete@example.com');

    const create = await request(app)
      .post(`/api/shared/conversation/${chat._id}`)
      .set('Authorization', `Bearer ${token}`);

    await UserModel.deleteOne({ email: 'share-account-delete@example.com' });

    const publicResponse = await request(app).get(
      `/api/shared/${create.body.data.shareId}`,
    );

    expect(publicResponse.status).toBe(404);
    expect(publicResponse.headers['cache-control']).toBe('no-store');
  });

  it('returns 404 after the owner deletes a share', async () => {
    const app = createApp();
    const token = await register(app, 'share-owner-delete@example.com');
    const chat = await createConversation('share-owner-delete@example.com');

    const create = await request(app)
      .post(`/api/shared/conversation/${chat._id}`)
      .set('Authorization', `Bearer ${token}`);

    const shareId = create.body.data.shareId;

    const remove = await request(app)
      .delete(`/api/shared/${shareId}`)
      .set('Authorization', `Bearer ${token}`);

    const publicResponse = await request(app).get(`/api/shared/${shareId}`);

    expect(remove.status).toBe(200);
    expect(publicResponse.status).toBe(404);
    expect(publicResponse.headers['cache-control']).toBe('no-store');
  });

  it('rejects conversations larger than 1 MiB when creating a share', async () => {
    const app = createApp();
    const token = await register(app, 'share-large@example.com');
    const chat = await createConversation('share-large@example.com');

    await MessageModel.updateOne(
      { chatId: chat._id, role: 'user' },
      { $set: { content: 'x'.repeat(1024 * 1024 + 1) } },
    );

    const response = await request(app)
      .post(`/api/shared/conversation/${chat._id}`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(413);
    expect(JSON.stringify(response.body)).toContain(
      'This conversation is too large to share',
    );
    expect(await SharedChatModel.countDocuments()).toBe(0);
  });

  it('rate limits repeated public requests', async () => {
    const app = createApp();
    const shareId = 'a'.repeat(64);
    let lastResponse;

    for (let index = 0; index < 31; index += 1) {
      lastResponse = await request(app).get(`/api/shared/${shareId}`);
    }

    expect(lastResponse?.status).toBe(429);
    expect(lastResponse?.headers['cache-control']).toBe('no-store');
  });
});
