import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from './app.js';
import { ChatModel } from './models/chat.model.js';
import { MessageModel } from './models/message.model.js';
import { UserModel } from './models/user.model.js';

let mongo: MongoMemoryServer;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
});

beforeEach(() => {
  app = createApp();
});

afterEach(async () => {
  await Promise.all([
    ChatModel.deleteMany({}),
    MessageModel.deleteMany({}),
    UserModel.deleteMany({}),
  ]);
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

const register = async (email: string) => {
  const response = await request(app).post('/api/auth/register').send({
    name: 'Student',
    email,
    password: 'valid-pass-123',
  });

  expect(response.status).toBe(201);

  return response.body.data.accessToken as string;
};

const createConversation = async (userId: mongoose.Types.ObjectId) => {
  return ChatModel.create({
    userId,
    title: 'Test Conversation',
  });
};

const createMessage = async (
  chatId: mongoose.Types.ObjectId,
  userId: mongoose.Types.ObjectId,
  role: 'user' | 'assistant' = 'user',
) => {
  return MessageModel.create({
    chatId,
    userId,
    role,
    content: `Test ${role} message`,
  });
};

describe('Saved messages API', () => {
  it('saves a message', async () => {
    const token = await register('save@example.com');
    const user = await UserModel.findOne({ email: 'save@example.com' });
    const chat = await createConversation(user!._id);
    const message = await createMessage(chat._id, user!._id);

    const response = await request(app)
      .patch(`/api/conversation/${chat.id}/messages/${message.id}/saved`)
      .set('Authorization', `Bearer ${token}`)
      .send({ saved: true });

    expect(response.status).toBe(200);

    const updated = await MessageModel.findById(message.id);
    expect(updated?.savedAt).toBeInstanceOf(Date);
  });

  it('unsaves a message', async () => {
    const token = await register('unsave@example.com');
    const user = await UserModel.findOne({ email: 'unsave@example.com' });
    const chat = await createConversation(user!._id);
    const message = await createMessage(chat._id, user!._id);

    await MessageModel.updateOne(
      { _id: message.id },
      { $set: { savedAt: new Date() } },
    );

    const response = await request(app)
      .patch(`/api/conversation/${chat.id}/messages/${message.id}/saved`)
      .set('Authorization', `Bearer ${token}`)
      .send({ saved: false });

    expect(response.status).toBe(200);

    const updated = await MessageModel.findById(message.id);
    expect(updated?.savedAt).toBeUndefined();
  });

  it('does not allow another user to save someone else’s message', async () => {
    const ownerToken = await register('owner@example.com');
    const otherToken = await register('other@example.com');

    const owner = await UserModel.findOne({ email: 'owner@example.com' });
    const chat = await createConversation(owner!._id);
    const message = await createMessage(chat._id, owner!._id);

    const response = await request(app)
      .patch(`/api/conversation/${chat.id}/messages/${message.id}/saved`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ saved: true });

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);

    const unchanged = await MessageModel.findById(message.id);
    expect(unchanged?.savedAt).toBeUndefined();

    expect(ownerToken).toBeTruthy();
  });

  it('does not save a message belonging to another conversation', async () => {
    const token = await register('wrong-chat@example.com');
    const user = await UserModel.findOne({ email: 'wrong-chat@example.com' });

    const chat1 = await createConversation(user!._id);
    const chat2 = await createConversation(user!._id);
    const message = await createMessage(chat2._id, user!._id);

    const response = await request(app)
      .patch(`/api/conversation/${chat1.id}/messages/${message.id}/saved`)
      .set('Authorization', `Bearer ${token}`)
      .send({ saved: true });

    expect(response.status).toBe(404);
  });

  it('rejects an invalid saved value', async () => {
    const token = await register('invalid@example.com');
    const user = await UserModel.findOne({ email: 'invalid@example.com' });
    const chat = await createConversation(user!._id);
    const message = await createMessage(chat._id, user!._id);

    const response = await request(app)
      .patch(`/api/conversation/${chat.id}/messages/${message.id}/saved`)
      .set('Authorization', `Bearer ${token}`)
      .send({ saved: 'true' });

    expect(response.status).toBe(400);
  });

  it('rejects unauthenticated save requests', async () => {
    const user = await UserModel.create({
      name: 'Student',
      email: 'unauth@example.com',
      password: 'valid-pass-123',
    });

    const chat = await createConversation(user._id);
    const message = await createMessage(chat._id, user._id);

    const response = await request(app)
      .patch(`/api/conversation/${chat.id}/messages/${message.id}/saved`)
      .send({ saved: true });

    expect(response.status).toBe(401);
  });

  it('lists saved messages with their conversation title', async () => {
    const token = await register('list@example.com');
    const user = await UserModel.findOne({ email: 'list@example.com' });
    const chat = await createConversation(user!._id);
    const message = await createMessage(chat._id, user!._id, 'assistant');

    await MessageModel.updateOne(
      { _id: message.id },
      { $set: { savedAt: new Date() } },
    );

    const response = await request(app)
      .get('/api/saved-messages')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.data.messages).toHaveLength(1);
    expect(response.body.data.messages[0].chatId.title).toBe(
      'Test Conversation',
    );
  });

  it('returns saved messages newest first', async () => {
    const token = await register('newest@example.com');
    const user = await UserModel.findOne({ email: 'newest@example.com' });
    const chat = await createConversation(user!._id);

    const first = await createMessage(chat._id, user!._id);
    const second = await createMessage(chat._id, user!._id);

    const firstDate = new Date('2026-01-01T10:00:00.000Z');
    const secondDate = new Date('2026-01-02T10:00:00.000Z');

    await MessageModel.updateOne(
      { _id: first.id },
      { $set: { savedAt: firstDate } },
    );

    await MessageModel.updateOne(
      { _id: second.id },
      { $set: { savedAt: secondDate } },
    );

    const response = await request(app)
      .get('/api/saved-messages')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.data.messages).toHaveLength(2);

    expect(
      response.body.data.messages[0].id ??
        response.body.data.messages[0]._id,
    ).toBe(second.id.toString());

    expect(
      response.body.data.messages[1].id ??
        response.body.data.messages[1]._id,
    ).toBe(first.id.toString());
  });

  it('does not return another user’s saved messages', async () => {
    const ownerToken = await register('saved-owner@example.com');
    const otherToken = await register('saved-other@example.com');

    const owner = await UserModel.findOne({
      email: 'saved-owner@example.com',
    });

    const chat = await createConversation(owner!._id);
    const message = await createMessage(chat._id, owner!._id);

    await MessageModel.updateOne(
      { _id: message.id },
      { $set: { savedAt: new Date() } },
    );

    const response = await request(app)
      .get('/api/saved-messages')
      .set('Authorization', `Bearer ${otherToken}`);

    expect(response.status).toBe(200);
    expect(response.body.data.messages).toHaveLength(0);

    expect(ownerToken).toBeTruthy();
  });

  it('returns the next page when more than 20 messages are saved', async () => {
    const token = await register('pagination@example.com');
    const user = await UserModel.findOne({ email: 'pagination@example.com' });
    const chat = await createConversation(user!._id);

    for (let index = 0; index < 21; index += 1) {
      const message = await createMessage(chat._id, user!._id);

      await MessageModel.updateOne(
        { _id: message.id },
        { $set: { savedAt: new Date(Date.now() + index * 1000) } },
      );
    }

    const response = await request(app)
      .get('/api/saved-messages')
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.data.messages).toHaveLength(20);
    expect(response.body.data.nextPage).toBeTruthy();
  });

  it('returns the next page using the pagination cursor', async () => {
    const token = await register('cursor@example.com');
    const user = await UserModel.findOne({ email: 'cursor@example.com' });
    const chat = await createConversation(user!._id);

    for (let index = 0; index < 21; index += 1) {
      const message = await createMessage(chat._id, user!._id);

      await MessageModel.updateOne(
        { _id: message.id },
        { $set: { savedAt: new Date(Date.now() + index * 1000) } },
      );
    }

    const firstPage = await request(app)
      .get('/api/saved-messages')
      .set('Authorization', `Bearer ${token}`);

    const cursor = firstPage.body.data.nextPage;

    const secondPage = await request(app)
      .get('/api/saved-messages')
      .query({
        beforeSavedAt: cursor.beforeSavedAt,
        beforeId: cursor.beforeId,
      })
      .set('Authorization', `Bearer ${token}`);

    expect(secondPage.status).toBe(200);
    expect(secondPage.body.data.messages).toHaveLength(1);
  });

  it('rejects incomplete pagination cursor', async () => {
    const token = await register('incomplete@example.com');

    const response = await request(app)
      .get('/api/saved-messages')
      .query({ beforeId: new mongoose.Types.ObjectId().toString() })
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(400);
  });
});
