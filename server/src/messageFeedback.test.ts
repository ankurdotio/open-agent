import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from './app.js';
import { ChatModel } from './models/chat.model.js';
import { MessageModel } from './models/message.model.js';
import { UserModel } from './models/user.model.js';

let mongo: MongoMemoryServer;
const app = createApp();

/** Registers a user and returns their access token and id. */
async function register(email: string) {
  const response = await request(app).post('/api/auth/register').send({
    name: 'Student',
    email,
    password: 'valid-pass-123',
  });
  const user = await UserModel.findOne({ email });
  return { token: response.body.data.accessToken as string, userId: user!._id };
}

/** Creates a chat with one question and one answer for the given user. */
async function createChat(userId: mongoose.Types.ObjectId) {
  const chat = await ChatModel.create({ userId });
  const question = await MessageModel.create({ chatId: chat._id, userId, role: 'user', content: 'Hi' });
  const answer = await MessageModel.create({ chatId: chat._id, userId, role: 'assistant', content: 'Hello!' });
  return { chatId: chat._id.toString(), questionId: question._id.toString(), answerId: answer._id.toString() };
}

function rate(token: string, chatId: string, messageId: string, body: object) {
  return request(app)
    .patch(`/api/conversation/${chatId}/messages/${messageId}/feedback`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
}

describe('message feedback API', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
  });

  afterEach(async () => {
    await Promise.all([ChatModel.deleteMany({}), MessageModel.deleteMany({}), UserModel.deleteMany({})]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo.stop();
  });

  it('saves a thumbs up and returns it with the message list', async () => {
    const { token, userId } = await register('up@example.com');
    const { chatId, answerId } = await createChat(userId);

    const response = await rate(token, chatId, answerId, { rating: 'up' });
    const list = await request(app)
      .get(`/api/conversation/${chatId}/messages`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.body.data.message).toMatchObject({ id: answerId, rating: 'up' });
    expect(list.body.data.messages[1]).toMatchObject({ id: answerId, rating: 'up' });
    expect(list.body.data.messages[0].rating).toBeNull();
  });

  it('saves a thumbs down with a reason, then clears both when the rating is null', async () => {
    const { token, userId } = await register('down@example.com');
    const { chatId, answerId } = await createChat(userId);

    const down = await rate(token, chatId, answerId, { rating: 'down', reason: '  Wrong answer  ' });
    const cleared = await rate(token, chatId, answerId, { rating: null });
    const saved = await MessageModel.findById(answerId);

    expect(down.status).toBe(200);
    expect(down.body.data.message).toMatchObject({ rating: 'down', ratingReason: 'Wrong answer' });
    expect(cleared.status).toBe(200);
    expect(saved?.rating).toBeNull();
    expect(saved?.ratingReason).toBeUndefined();
  });

  it("returns 404 for another user's conversation and leaves the message unrated", async () => {
    const owner = await register('owner@example.com');
    const other = await register('other@example.com');
    const { chatId, answerId } = await createChat(owner.userId);

    const response = await rate(other.token, chatId, answerId, { rating: 'down' });

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({ success: false, error: { code: 'CONVERSATION_NOT_FOUND' } });
    expect((await MessageModel.findById(answerId))?.rating).toBeNull();
  });

  it('returns 404 for a user message or a message from another conversation', async () => {
    const { token, userId } = await register('only-answers@example.com');
    const first = await createChat(userId);
    const second = await createChat(userId);

    const userMessage = await rate(token, first.chatId, first.questionId, { rating: 'up' });
    const otherChat = await rate(token, first.chatId, second.answerId, { rating: 'up' });

    expect(userMessage.status).toBe(404);
    expect(userMessage.body.error.code).toBe('MESSAGE_NOT_FOUND');
    expect(otherChat.status).toBe(404);
    expect(otherChat.body.error.code).toBe('MESSAGE_NOT_FOUND');
  });

  it.each([
    ['the rating is missing', {}, 'rating'],
    ['the rating is unknown', { rating: 'meh' }, 'rating'],
    ['the reason is not text', { rating: 'down', reason: ['bad'] }, 'reason'],
    ['the reason is too long', { rating: 'down', reason: 'a'.repeat(501) }, 'reason'],
  ])('rejects the request when %s', async (_label, body, field) => {
    const { token, userId } = await register('invalid@example.com');
    const { chatId, answerId } = await createChat(userId);

    const response = await rate(token, chatId, answerId, body);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.details[0].field).toBe(field);
  });

  it('rejects an invalid message id', async () => {
    const { token, userId } = await register('bad-id@example.com');
    const { chatId } = await createChat(userId);

    const response = await rate(token, chatId, 'not-an-id', { rating: 'up' });

    expect(response.status).toBe(400);
    expect(response.body.error.details).toContainEqual({ field: 'messageId', message: 'Invalid message id' });
  });
});
