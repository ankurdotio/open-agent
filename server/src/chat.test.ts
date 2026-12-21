import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AIMessage } from '@langchain/core/messages';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { buildAgent } from './agent/agent.js';
import { buildTitleAgent } from './agent/titleAgent.js';
import { createApp } from './app.js';
import { ChatModel } from './models/chat.model.js';
import { MessageModel } from './models/message.model.js';
import { UserModel } from './models/user.model.js';
import { ScriptedModel } from './test/scriptedModel.js';

let mongo: MongoMemoryServer;

/** Creates an app whose reply and title agents return scripted messages. */
function scriptedApp(
  replies: AIMessage[],
  titles: AIMessage[] = [],
  beforeGenerate?: (responseIndex: number) => Promise<void>,
) {
  return createApp({
    buildAgent: () => buildAgent(new ScriptedModel(replies, beforeGenerate)),
    buildTitleAgent: () => buildTitleAgent(new ScriptedModel(titles)),
  });
}

async function register(app: ReturnType<typeof createApp>, email: string) {
  const response = await request(app).post('/api/auth/register').send({
    name: 'Student',
    email,
    password: 'valid-pass-123',
  });
  return response.body.data.accessToken as string;
}

function conversationIdFrom(stream: string) {
  return /event: conversation\ndata: \{"conversationId":"([a-f0-9]{24})"/.exec(stream)?.[1] ?? '';
}

describe('conversation API', () => {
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
    await mongo.stop();
  });

  it('starts a conversation, streams the reply, saves both messages, and saves the AI title', async () => {
    const app = scriptedApp(
      [new AIMessage('The answer is 42.')],
      [new AIMessage('"Title: The Ultimate Answer."')],
    );
    const token = await register(app, 'stream@example.com');
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'What is the answer?' });
    const chatId = conversationIdFrom(response.text);
    const messages = await MessageModel.find({ chatId }).sort({ createdAt: 1 });
    const savedChat = await ChatModel.findById(chatId);

    expect(response.status).toBe(200);
    expect(response.text).toMatch(
      /^event: conversation\ndata: \{"conversationId":"[a-f0-9]{24}","title":"New chat"\}/,
    );
    expect(response.text).toContain('event: token');
    expect(response.text).toContain('event: done');
    expect(response.text).toContain(
      `event: title\ndata: {"conversationId":"${chatId}","title":"The Ultimate Answer"}`,
    );
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages[1].content).toBe('The answer is 42.');
    expect(savedChat?.title).toBe('The Ultimate Answer');
  });

  it('continues an existing conversation without creating or renaming one', async () => {
    const app = scriptedApp(
      [new AIMessage('Hi!'), new AIMessage('Still here.')],
      [new AIMessage('Friendly Greeting')],
    );
    const token = await register(app, 'continue@example.com');
    const first = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hello' });
    const chatId = conversationIdFrom(first.text);
    const second = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Are you there?', conversationId: chatId });
    const messages = await MessageModel.find({ chatId }).sort({ createdAt: 1 });

    expect(second.status).toBe(200);
    expect(second.text).toContain(
      `event: conversation\ndata: {"conversationId":"${chatId}","title":"Friendly Greeting"}`,
    );
    expect(second.text).not.toContain('event: title');
    expect(messages.map((message) => message.content)).toEqual([
      'Hello',
      'Hi!',
      'Are you there?',
      'Still here.',
    ]);
    expect(await ChatModel.countDocuments()).toBe(1);
  });

  it('falls back to the first message when the title agent fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = scriptedApp([new AIMessage('Sure.')]);
    const token = await register(app, 'fallback@example.com');
    const content = 'Plan a relaxed three-day weekend itinerary for Kyoto in spring';
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content });
    const savedChat = await ChatModel.findById(conversationIdFrom(response.text));

    expect(response.text).toContain('event: done');
    expect(savedChat?.title).toBe(content.slice(0, 40).trim());
    expect(response.text).toContain(`"title":"${content.slice(0, 40).trim()}"`);
  });

  it('lists and gets conversations, and hides conversations owned by another user', async () => {
    const app = scriptedApp([new AIMessage('Hello.')], [new AIMessage('Greeting')]);
    const firstToken = await register(app, 'first@example.com');
    const secondToken = await register(app, 'second@example.com');
    const created = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${firstToken}`)
      .send({ content: 'Hi' });
    const chatId = conversationIdFrom(created.text);
    const list = await request(app).get('/api/conversation').set('Authorization', `Bearer ${firstToken}`);
    const get = await request(app)
      .get(`/api/conversation/${chatId}`)
      .set('Authorization', `Bearer ${firstToken}`);
    const messages = await request(app)
      .get(`/api/conversation/${chatId}/messages`)
      .set('Authorization', `Bearer ${firstToken}`);
    const hidden = await request(app)
      .get(`/api/conversation/${chatId}`)
      .set('Authorization', `Bearer ${secondToken}`);
    const hijack = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${secondToken}`)
      .send({ content: 'Let me in', conversationId: chatId });

    expect(list.body.data.conversations).toHaveLength(1);
    expect(get.body.data.conversation).toMatchObject({ id: chatId, title: 'Greeting' });
    expect(messages.body.data.messages).toHaveLength(2);
    expect(hidden.status).toBe(404);
    expect(hidden.body.error.code).toBe('CONVERSATION_NOT_FOUND');
    expect(hijack.status).toBe(404);
    expect(hijack.body.error.code).toBe('CONVERSATION_NOT_FOUND');
    expect(await MessageModel.countDocuments({ content: 'Let me in' })).toBe(0);
  });

  it('renames an owned conversation and returns the updated conversation', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'rename@example.com');
    const user = await UserModel.findOne({ email: 'rename@example.com' });
    const chat = await ChatModel.create({ userId: user?._id });

    const response = await request(app)
      .patch(`/api/conversation/${chat._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'Weekend plans' });

    expect(response.status).toBe(200);
    expect(response.body.data.conversation).toMatchObject({
      id: chat._id.toString(),
      title: 'Weekend plans',
    });
    expect((await ChatModel.findById(chat._id))?.title).toBe('Weekend plans');
  });

  it('rejects an empty or overlong conversation title', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'invalid-rename@example.com');
    const user = await UserModel.findOne({ email: 'invalid-rename@example.com' });
    const chat = await ChatModel.create({ userId: user?._id });

    const empty = await request(app)
      .patch(`/api/conversation/${chat._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: '   ' });
    const tooLong = await request(app)
      .patch(`/api/conversation/${chat._id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'a'.repeat(81) });

    expect(empty.status).toBe(400);
    expect(empty.body.error.details).toContainEqual({
      field: 'title',
      message: 'Title must be 1–80 characters',
    });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.details).toContainEqual({
      field: 'title',
      message: 'Title must be 1–80 characters',
    });
    expect((await ChatModel.findById(chat._id))?.title).toBe('New chat');
  });

  it('does not allow another user to rename a conversation', async () => {
    const app = scriptedApp([]);
    await register(app, 'rename-owner@example.com');
    const otherToken = await register(app, 'rename-other@example.com');
    const user = await UserModel.findOne({ email: 'rename-owner@example.com' });
    const chat = await ChatModel.create({ userId: user?._id });

    const response = await request(app)
      .patch(`/api/conversation/${chat._id}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ title: 'Not yours' });

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      success: false,
      error: { code: 'CONVERSATION_NOT_FOUND' },
    });
    expect((await ChatModel.findById(chat._id))?.title).toBe('New chat');
  });

  it('regenerates the latest assistant answer without creating another message', async () => {
    const app = scriptedApp(
      [new AIMessage('Original answer.'), new AIMessage('Regenerated answer.')],
      [new AIMessage('"Microservices overview"')],
    );
    const token = await register(app, 'regenerate@example.com');

    const first = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Explain microservices.' });

    const chatId = conversationIdFrom(first.text);
    const originalMessages = await MessageModel.find({ chatId }).sort({ createdAt: 1 });
    const originalAssistantId = originalMessages[1]._id.toString();

    const regenerated = await request(app)
      .post(`/api/conversation/${chatId}/regenerate`)
      .set('Authorization', `Bearer ${token}`);

    const messages = await MessageModel.find({ chatId }).sort({ createdAt: 1 });

    expect(regenerated.status).toBe(200);
    expect(regenerated.text).toContain('event: token');
    expect(regenerated.text).toContain('event: done');
    expect(messages).toHaveLength(2);
    expect(messages[0].content).toBe('Explain microservices.');
    expect(messages[1]._id.toString()).toBe(originalAssistantId);
    expect(messages[1].content).toBe('Regenerated answer.');
  });

  it('rejects a new message while regeneration owns the generation guard', async () => {
    let markGenerationStarted!: () => void;
    let releaseGeneration!: () => void;

    const generationStarted = new Promise<void>((resolve) => {
      markGenerationStarted = resolve;
    });

    const generationGate = new Promise<void>((resolve) => {
      releaseGeneration = resolve;
    });

    const app = scriptedApp(
      [new AIMessage('Original answer.'), new AIMessage('Regenerated answer.')],
      [],
      async (responseIndex) => {
        if (responseIndex === 1) {
          markGenerationStarted();
          await generationGate;
        }
      },
    );

    const token = await register(app, 'concurrent-send@example.com');

    const first = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Explain microservices.' });

    const chatId = conversationIdFrom(first.text);

    const regeneration = request(app)
      .post(`/api/conversation/${chatId}/regenerate`)
      .set('Authorization', `Bearer ${token}`)
      .then((response) => response);

    await generationStarted;

    try {
      const concurrentMessage = await request(app)
        .post('/api/conversation')
        .set('Authorization', `Bearer ${token}`)
        .send({
          conversationId: chatId,
          content: 'Explain containers too.',
        });

      expect(concurrentMessage.status).toBe(409);
      expect(concurrentMessage.body.error.code).toBe('GENERATION_IN_PROGRESS');
    } finally {
      releaseGeneration();
    }

    const regenerationResponse = await regeneration;
    const messages = await MessageModel.find({ chatId }).sort({ createdAt: 1 });

    expect(regenerationResponse.status).toBe(200);
    expect(regenerationResponse.text).toContain('event: done');
    expect(messages).toHaveLength(2);
    expect(messages[1].content).toBe('Regenerated answer.');
  });

  it('rejects a concurrent regeneration while another regeneration owns the generation guard', async () => {
    let markGenerationStarted!: () => void;
    let releaseGeneration!: () => void;

    const generationStarted = new Promise<void>((resolve) => {
      markGenerationStarted = resolve;
    });

    const generationGate = new Promise<void>((resolve) => {
      releaseGeneration = resolve;
    });

    const app = scriptedApp(
      [new AIMessage('Original answer.'), new AIMessage('Regenerated answer.')],
      [],
      async (responseIndex) => {
        if (responseIndex === 1) {
          markGenerationStarted();
          await generationGate;
        }
      },
    );

    const token = await register(app, 'concurrent-regenerate@example.com');

    const first = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Explain microservices.' });

    const chatId = conversationIdFrom(first.text);

    const regeneration = request(app)
      .post(`/api/conversation/${chatId}/regenerate`)
      .set('Authorization', `Bearer ${token}`)
      .then((response) => response);

    // Wait until the first regeneration has acquired the generation guard and started generating.
    await generationStarted;

    try {
      const concurrentRegeneration = await request(app)
        .post(`/api/conversation/${chatId}/regenerate`)
        .set('Authorization', `Bearer ${token}`);

      expect(concurrentRegeneration.status).toBe(409);
      expect(concurrentRegeneration.body.error.code).toBe('GENERATION_IN_PROGRESS');
    } finally {
      releaseGeneration();
    }

    const regenerationResponse = await regeneration;
    const messages = await MessageModel.find({ chatId }).sort({ createdAt: 1 });

    expect(regenerationResponse.status).toBe(200);
    expect(regenerationResponse.text).toContain('event: done');
    expect(messages).toHaveLength(2);
    expect(messages[1].content).toBe('Regenerated answer.');
  });

  it('does not allow another user to regenerate a conversation', async () => {
    const app = scriptedApp([]);
    await register(app, 'regenerate-owner@example.com');
    const otherToken = await register(app, 'regenerate-other@example.com');
    const user = await UserModel.findOne({ email: 'regenerate-owner@example.com' });
    const chat = await ChatModel.create({ userId: user?._id });

    const response = await request(app)
      .post(`/api/conversation/${chat._id}/regenerate`)
      .set('Authorization', `Bearer ${otherToken}`);

    expect(response.status).toBe(404);
    expect(response.body).toMatchObject({
      success: false,
      error: { code: 'CONVERSATION_NOT_FOUND' },
    });
    expect(await MessageModel.countDocuments({ chatId: chat._id })).toBe(0);
  });

  it('rejects regeneration when the latest message is not a completed assistant answer', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'invalid-regenerate@example.com');
    const user = await UserModel.findOne({ email: 'invalid-regenerate@example.com' });
    const chat = await ChatModel.create({ userId: user?._id });

    await MessageModel.create({
      chatId: chat._id,
      userId: user?._id,
      role: 'user',
      content: 'Explain microservices.',
    });

    const response = await request(app)
      .post(`/api/conversation/${chat._id}/regenerate`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_REGENERATION');
    expect(await MessageModel.countDocuments({ chatId: chat._id })).toBe(1);
  });

  it('rejects regeneration when a newer user message follows the assistant answer', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'pending-regenerate@example.com');
    const user = await UserModel.findOne({ email: 'pending-regenerate@example.com' });
    const chat = await ChatModel.create({ userId: user?._id });

    await MessageModel.create({
      chatId: chat._id,
      userId: user?._id,
      role: 'user',
      content: 'First question.',
    });

    await MessageModel.create({
      chatId: chat._id,
      userId: user?._id,
      role: 'assistant',
      content: 'First answer.',
    });

    await MessageModel.create({
      chatId: chat._id,
      userId: user?._id,
      role: 'user',
      content: 'Second question.',
    });

    const response = await request(app)
      .post(`/api/conversation/${chat._id}/regenerate`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_REGENERATION');
    expect(await MessageModel.countDocuments({ chatId: chat._id })).toBe(3);
  });

  it('streams tool lifecycle events and persists tools used', async () => {
    const app = scriptedApp(
      [
        new AIMessage({
          content: '',
          tool_calls: [
            {
              name: 'calculator',
              args: { expression: '18 * 2499 / 100' },
              id: 'tool-call',
              type: 'tool_call',
            },
          ],
        }),
        new AIMessage('The result is 449.82.'),
      ],
      [new AIMessage('Percentage Calculation')],
    );
    const token = await register(app, 'tool@example.com');
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Calculate 18% of 2499.' });
    const assistant = await MessageModel.findOne({
      chatId: conversationIdFrom(response.text),
      role: 'assistant',
    });

    expect(response.text).toContain('event: tool\ndata: {"name":"calculator","status":"started"}');
    expect(response.text).toContain('event: tool\ndata: {"name":"calculator","status":"finished"}');
    expect(response.text).toContain('"toolsUsed":["calculator"]');
    expect(assistant?.toolsUsed).toEqual(['calculator']);
  });

  it('rejects an empty message or an invalid conversation id before beginning the SSE stream', async () => {
    const app = createApp();
    const token = await register(app, 'empty@example.com');
    const empty = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: '   ' });
    const badId = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hello', conversationId: 'not-an-id' });

    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');
    expect(badId.status).toBe(400);
    expect(badId.body.error.details).toContainEqual({
      field: 'conversationId',
      message: 'Invalid conversation id',
    });
    expect(await ChatModel.countDocuments()).toBe(0);
  });

  it('updates conversation activity when the assistant reply fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const app = scriptedApp([]);
    const token = await register(app, 'failed-reply@example.com');

    const user = await UserModel.findOne({ email: 'failed-reply@example.com' });
    const chat = await ChatModel.create({
      userId: user?._id,
      title: 'Existing conversation',
    });

    const oldUpdatedAt = new Date('2020-01-01T00:00:00.000Z');

    await ChatModel.updateOne(
      { _id: chat._id },
      { $set: { updatedAt: oldUpdatedAt } },
      { timestamps: false },
    );

    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({
        content: 'Hello, assistant!',
        conversationId: chat._id.toString(),
      });

    const updatedChat = await ChatModel.findById(chat._id);

    expect(response.text).toContain('event: error');
    expect(updatedChat).not.toBeNull();
    expect(updatedChat!.updatedAt.getTime()).toBeGreaterThan(oldUpdatedAt.getTime());
  });
});
