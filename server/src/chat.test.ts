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
function scriptedApp(replies: AIMessage[], titles: AIMessage[] = []) {
  return createApp({
    buildAgent: () => buildAgent(new ScriptedModel(replies)),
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
    const app = scriptedApp([new AIMessage('The answer is 42.')], [new AIMessage('"Title: The Ultimate Answer."')]);
    const token = await register(app, 'stream@example.com');
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'What is the answer?' });
    const chatId = conversationIdFrom(response.text);
    const messages = await MessageModel.find({ chatId }).sort({ createdAt: 1 });
    const savedChat = await ChatModel.findById(chatId);

    expect(response.status).toBe(200);
    expect(response.text).toMatch(/^event: conversation\ndata: \{"conversationId":"[a-f0-9]{24}","title":"New chat"\}/);
    expect(response.text).toContain('event: token');
    expect(response.text).toContain('event: done');
    expect(response.text).toContain(`event: title\ndata: {"conversationId":"${chatId}","title":"The Ultimate Answer"}`);
    expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
    expect(messages[1].content).toBe('The answer is 42.');
    expect(savedChat?.title).toBe('The Ultimate Answer');
  });

  it('continues an existing conversation without creating or renaming one', async () => {
    const app = scriptedApp([new AIMessage('Hi!'), new AIMessage('Still here.')], [new AIMessage('Friendly Greeting')]);
    const token = await register(app, 'continue@example.com');
    const first = await request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hello' });
    const chatId = conversationIdFrom(first.text);
    const second = await request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`)
      .send({ content: 'Are you there?', conversationId: chatId });
    const messages = await MessageModel.find({ chatId }).sort({ createdAt: 1 });

    expect(second.status).toBe(200);
    expect(second.text).toContain(`event: conversation\ndata: {"conversationId":"${chatId}","title":"Friendly Greeting"}`);
    expect(second.text).not.toContain('event: title');
    expect(messages.map((message) => message.content)).toEqual(['Hello', 'Hi!', 'Are you there?', 'Still here.']);
    expect(await ChatModel.countDocuments()).toBe(1);
  });

  it('falls back to the first message when the title agent fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const app = scriptedApp([new AIMessage('Sure.')]);
    const token = await register(app, 'fallback@example.com');
    const content = 'Plan a relaxed three-day weekend itinerary for Kyoto in spring';
    const response = await request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`)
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
    const created = await request(app).post('/api/conversation').set('Authorization', `Bearer ${firstToken}`)
      .send({ content: 'Hi' });
    const chatId = conversationIdFrom(created.text);
    const list = await request(app).get('/api/conversation').set('Authorization', `Bearer ${firstToken}`);
    const get = await request(app).get(`/api/conversation/${chatId}`).set('Authorization', `Bearer ${firstToken}`);
    const messages = await request(app).get(`/api/conversation/${chatId}/messages`)
      .set('Authorization', `Bearer ${firstToken}`);
    const hidden = await request(app).get(`/api/conversation/${chatId}`).set('Authorization', `Bearer ${secondToken}`);
    const hijack = await request(app).post('/api/conversation').set('Authorization', `Bearer ${secondToken}`)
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
    const assistant = await MessageModel.findOne({ chatId: conversationIdFrom(response.text), role: 'assistant' });

    expect(response.text).toContain('event: tool\ndata: {"name":"calculator","status":"started"}');
    expect(response.text).toContain('event: tool\ndata: {"name":"calculator","status":"finished"}');
    expect(response.text).toContain('"toolsUsed":["calculator"]');
    expect(assistant?.toolsUsed).toEqual(['calculator']);
  });

  it('rejects an empty message or an invalid conversation id before beginning the SSE stream', async () => {
    const app = createApp();
    const token = await register(app, 'empty@example.com');
    const empty = await request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`)
      .send({ content: '   ' });
    const badId = await request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hello', conversationId: 'not-an-id' });

    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');
    expect(badId.status).toBe(400);
    expect(badId.body.error.details).toContainEqual({ field: 'conversationId', message: 'Invalid conversation id' });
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

  it('branches a conversation through the selected message', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'branch@example.com');
    const user = await UserModel.findOne({ email: 'branch@example.com' });

    const chat = await ChatModel.create({
      userId: user!._id,
      title: 'Project discussion',
    });

    const firstTime = new Date('2026-01-01T10:00:00Z');

    const messages = await MessageModel.create([
      {
        chatId: chat._id,
        userId: user!._id,
        role: 'user',
        content: 'First message',
        createdAt: firstTime,
      },
      {
        chatId: chat._id,
        userId: user!._id,
        role: 'assistant',
        content: 'Second message',
        createdAt: new Date(firstTime.getTime() + 1000),
      },
      {
        chatId: chat._id,
        userId: user!._id,
        role: 'user',
        content: 'Third message',
        createdAt: new Date(firstTime.getTime() + 2000),
      },
    ]);

    const response = await request(app)
      .post(`/api/conversation/${chat._id}/messages/${messages[1]._id}/branch`)
      .set('Authorization', `Bearer ${token}`);

    const branchId = response.body.data.conversation?.id;
    const branchMessages = await MessageModel.find({ chatId: branchId })
      .sort({ createdAt: 1, _id: 1 });
    const originalMessages = await MessageModel.find({ chatId: chat._id });

    expect(response.status).toBe(201);
    expect(response.body.data.conversation.title).toBe('Project discussion (branch)');
    expect(branchMessages.map((message) => message.content)).toEqual([
      'First message',
      'Second message',
    ]);
    const originalIds = new Set(messages.map((message) => message._id.toString()));

    expect(branchMessages.every((message) => !originalIds.has(message._id.toString()))).toBe(true);
    expect(originalMessages).toHaveLength(3);
  });

  it('branches long conversations without skipping messages', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'branch-long@example.com');
    const user = await UserModel.findOne({ email: 'branch-long@example.com' });

    const chat = await ChatModel.create({
      userId: user!._id,
      title: 'Long conversation',
    });

    const firstTime = new Date('2026-01-01T10:00:00Z');
    const messages = await MessageModel.create(
      Array.from({ length: 205 }, (_, index) => ({
        chatId: chat._id,
        userId: user!._id,
        role: index % 2 === 0 ? 'user' as const : 'assistant' as const,
        content: `Message ${index + 1}`,
        createdAt: new Date(firstTime.getTime() + index * 1000),
      })),
    );

    const selectedMessage = messages[204];

    const response = await request(app)
      .post(`/api/conversation/${chat._id}/messages/${selectedMessage._id}/branch`)
      .set('Authorization', `Bearer ${token}`);

    const branchMessages = await MessageModel.find({
      chatId: response.body.data.conversation?.id,
    }).sort({ createdAt: 1, _id: 1 });

    expect(response.status).toBe(201);
    expect(branchMessages).toHaveLength(205);
    expect(branchMessages.map((message) => message.content)).toEqual(
      messages.map((message) => message.content),
    );
  });

  it('does not allow another user to branch a conversation', async () => {
    const app = scriptedApp([]);
    await register(app, 'branch-owner@example.com');
    const otherToken = await register(app, 'branch-other@example.com');
    const owner = await UserModel.findOne({ email: 'branch-owner@example.com' });

    const chat = await ChatModel.create({ userId: owner!._id });
    const message = await MessageModel.create({
      chatId: chat._id,
      userId: owner!._id,
      role: 'user',
      content: 'Private message',
    });

    const response = await request(app)
      .post(`/api/conversation/${chat._id}/messages/${message._id}/branch`)
      .set('Authorization', `Bearer ${otherToken}`);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('CONVERSATION_NOT_FOUND');
    expect(await ChatModel.countDocuments()).toBe(1);
    expect(await MessageModel.countDocuments()).toBe(1);
  });

  it('rejects a message that does not belong to the conversation', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'branch-invalid@example.com');
    const user = await UserModel.findOne({ email: 'branch-invalid@example.com' });

    const firstChat = await ChatModel.create({ userId: user!._id });
    const secondChat = await ChatModel.create({ userId: user!._id });

    const message = await MessageModel.create({
      chatId: secondChat._id,
      userId: user!._id,
      role: 'user',
      content: 'Different conversation',
    });

    const response = await request(app)
      .post(`/api/conversation/${firstChat._id}/messages/${message._id}/branch`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('MESSAGE_NOT_FOUND');
    expect(await ChatModel.countDocuments()).toBe(2);
  });
});
