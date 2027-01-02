import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from './app.js';
import { ChatModel } from './models/chat.model.js';
import { MessageModel } from './models/message.model.js';
import { UserModel } from './models/user.model.js';

let mongo: MongoMemoryServer;
const app = createApp();

async function register(email: string): Promise<string> {
  const response = await request(app).post('/api/auth/register').send({
    name: 'Student',
    email,
    password: 'valid-pass-123',
  });
  return response.body.data.accessToken as string;
}

function payload(
  originalChatId: string,
  messages: { role: string; content: string; createdAt: string | null }[] = [
    { role: 'user', content: 'Hello', createdAt: null },
  ],
) {
  return {
    originalChatId,
    title: 'Imported chat',
    createdAt: '2023-11-14T22:13:20.000Z',
    updatedAt: '2023-11-14T22:14:20.000Z',
    messages,
  };
}

describe('conversation import API', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all([ChatModel.deleteMany({}), MessageModel.deleteMany({}), UserModel.deleteMany({})]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo?.stop();
  });

  it('preserves dates, returns existing imports, and isolates duplicate IDs by user', async () => {
    const alice = await register('import-alice@example.com');
    const bob = await register('import-bob@example.com');
    const original = payload('same-source-id', [
      { role: 'user', content: 'Question', createdAt: '2023-11-14T22:13:21.000Z' },
      { role: 'assistant', content: 'Answer', createdAt: '2023-11-14T22:13:22.000Z' },
    ]);

    const imported = await request(app)
      .post('/api/import/conversation')
      .set('Authorization', `Bearer ${alice}`)
      .send(original)
      .expect(201);
    const duplicate = await request(app)
      .post('/api/import/conversation')
      .set('Authorization', `Bearer ${alice}`)
      .send(original)
      .expect(200);
    await request(app)
      .post('/api/import/conversation')
      .set('Authorization', `Bearer ${bob}`)
      .send(original)
      .expect(201);

    expect(imported.body.data.alreadyImported).toBe(false);
    expect(duplicate.body.data.alreadyImported).toBe(true);
    expect(await ChatModel.countDocuments()).toBe(2);
    expect(await MessageModel.countDocuments()).toBe(4);
    const aliceChatId = imported.body.data.conversation.id as string;
    const savedChat = await ChatModel.findById(aliceChatId);
    expect(savedChat?.createdAt.toISOString()).toBe(original.createdAt);
    expect(savedChat?.updatedAt.toISOString()).toBe(original.updatedAt);
    const savedMessages = await MessageModel.find({ chatId: aliceChatId }).sort({ createdAt: 1, _id: 1 });
    expect(savedMessages.map((message) => [message.role, message.content, message.createdAt.toISOString()])).toEqual([
      ['user', 'Question', '2023-11-14T22:13:21.000Z'],
      ['assistant', 'Answer', '2023-11-14T22:13:22.000Z'],
    ]);
  });

  it('enforces the message-count and per-message character limits', async () => {
    const token = await register('import-limits@example.com');
    const headers = { Authorization: `Bearer ${token}` };
    const fiveHundred = Array.from({ length: 500 }, () => ({ role: 'user', content: 'x', createdAt: null }));
    await request(app)
      .post('/api/import/conversation')
      .set(headers)
      .send(payload('exactly-500', fiveHundred))
      .expect(201);
    await request(app)
      .post('/api/import/conversation')
      .set(headers)
      .send(payload('too-many', [...fiveHundred, { role: 'user', content: 'x', createdAt: null }]))
      .expect(400);
    await request(app)
      .post('/api/import/conversation')
      .set(headers)
      .send(payload('max-length', [{ role: 'user', content: 'x'.repeat(20_000), createdAt: null }]))
      .expect(201);
    await request(app)
      .post('/api/import/conversation')
      .set(headers)
      .send(payload('too-long', [{ role: 'user', content: 'x'.repeat(20_001), createdAt: null }]))
      .expect(400);
  });

  it('applies the 1 MB limit only to imports and leaves other routes at 100 KB', async () => {
    const token = await register('import-size@example.com');
    const importResponse = await request(app)
      .post('/api/import/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send(payload('over-request-limit', [{ role: 'user', content: 'x'.repeat(1_100_000), createdAt: null }]))
      .expect(413);
    expect(importResponse.body.message).toMatch(/1 MB/);

    await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'x'.repeat(110 * 1024) })
      .expect(413);
  });

  it('removes inserted messages when creating the chat fails', async () => {
    const token = await register('import-atomic@example.com');
    vi.spyOn(ChatModel, 'create').mockRejectedValueOnce(new Error('simulated chat save failure'));

    await request(app)
      .post('/api/import/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send(payload('atomic-failure'))
      .expect(500);

    expect(await ChatModel.countDocuments()).toBe(0);
    expect(await MessageModel.countDocuments()).toBe(0);
  });
});
