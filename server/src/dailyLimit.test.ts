import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AIMessage } from '@langchain/core/messages';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { buildAgent } from './agent/agent.js';
import { buildTitleAgent } from './agent/titleAgent.js';
import { createApp } from './app.js';
import { dailyUsageDAO } from './DAO/dailyUsage.dao.js';
import { ChatModel } from './models/chat.model.js';
import { DailyUsageModel } from './models/dailyUsage.model.js';
import { MessageModel } from './models/message.model.js';
import { UserModel } from './models/user.model.js';
import { ScriptedModel } from './test/scriptedModel.js';

const setting = vi.hoisted(() => ({ limit: undefined as number | undefined }));

// Lets each test choose the limit before it creates the app.
vi.mock('./config/env.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./config/env.js')>();
  return {
    ...actual,
    config: {
      ...actual.config,
      get dailyMessageLimit() {
        return setting.limit;
      },
    },
  };
});

let mongo: MongoMemoryReplSet;

/** Creates an app with the given limit and counts how often a reply agent is used. */
function limitedApp(limit: number | undefined) {
  setting.limit = limit;
  const modelCalls = vi.fn();
  const app = createApp({
    buildAgent: () => {
      const model = new ScriptedModel(Array.from({ length: 30 }, () => new AIMessage('Hello')));
      const generate = model._generate.bind(model);
      vi.spyOn(model, '_generate').mockImplementation((...args) => {
        modelCalls();
        return generate(...args);
      });
      return buildAgent(model);
    },
    buildTitleAgent: () =>
      buildTitleAgent(new ScriptedModel(Array.from({ length: 30 }, () => new AIMessage('Title')))),
  });
  return { app, modelCalls };
}

async function register(app: ReturnType<typeof createApp>, email: string) {
  const response = await request(app)
    .post('/api/auth/register')
    .send({ name: 'Student', email, password: 'valid-pass-123' });
  return response.body.data.accessToken as string;
}

function send(app: ReturnType<typeof createApp>, token: string, body: object = { content: 'Hi' }) {
  return request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`).send(body);
}

async function usedToday(app: ReturnType<typeof createApp>, token: string) {
  const response = await request(app).get('/api/usage/today').set('Authorization', `Bearer ${token}`);
  return response.body.data as { limit: number | null; used: number; resetAt: string };
}

describe('daily message limit', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(mongo.getUri());
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all([
      ChatModel.deleteMany({}),
      MessageModel.deleteMany({}),
      UserModel.deleteMany({}),
      DailyUsageModel.deleteMany({}),
    ]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo.stop();
  });

  it('does not limit or count when no limit is set', async () => {
    const { app } = limitedApp(undefined);
    const token = await register(app, 'no-limit@example.com');

    for (let index = 0; index < 3; index += 1) {
      expect((await send(app, token)).status).toBe(200);
    }

    expect(await usedToday(app, token)).toMatchObject({ limit: null, used: 0 });
  });

  it('blocks at the limit without saving anything or calling the model', async () => {
    const { app, modelCalls } = limitedApp(1);
    const token = await register(app, 'reach-limit@example.com');
    expect((await send(app, token)).status).toBe(200);
    const chats = await ChatModel.countDocuments();
    const messages = await MessageModel.countDocuments();
    modelCalls.mockClear();

    const blocked = await send(app, token);

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('DAILY_LIMIT_REACHED');
    expect(blocked.body.error.details[0]).toMatchObject({ field: 'resetAt' });
    expect(await ChatModel.countDocuments()).toBe(chats);
    expect(await MessageModel.countDocuments()).toBe(messages);
    expect(modelCalls).not.toHaveBeenCalled();
  });

  it('never goes over the limit when many requests arrive at once', async () => {
    const { app } = limitedApp(3);
    const token = await register(app, 'parallel@example.com');

    const responses = await Promise.all(Array.from({ length: 10 }, () => send(app, token)));

    expect(responses.filter((response) => response.status === 200)).toHaveLength(3);
    expect(responses.filter((response) => response.status === 429)).toHaveLength(7);
    expect((await usedToday(app, token)).used).toBe(3);
  });

  it('starts a new count at midnight UTC', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    const before = new Date('2030-01-01T23:59:59.000Z');
    const after = new Date('2030-01-02T00:00:00.000Z');

    expect(await dailyUsageDAO.consume(userId, 1, before)).toBe(true);
    expect(await dailyUsageDAO.consume(userId, 1, before)).toBe(false);
    expect(await dailyUsageDAO.consume(userId, 1, after)).toBe(true);
  });

  it('counts each user separately', async () => {
    const { app } = limitedApp(1);
    const first = await register(app, 'first@example.com');
    const second = await register(app, 'second@example.com');

    expect((await send(app, first)).status).toBe(200);
    expect((await send(app, first)).status).toBe(429);
    expect((await send(app, second)).status).toBe(200);
  });

  it('does not count invalid messages or another user’s chat', async () => {
    const { app } = limitedApp(5);
    const owner = await register(app, 'owner@example.com');
    const other = await register(app, 'other@example.com');
    await send(app, owner);
    const chat = await ChatModel.findOne();

    expect((await send(app, other, { content: '' })).status).toBe(400);
    expect((await send(app, other, { content: 'Hi', conversationId: chat!.id })).status).toBe(404);
    expect((await usedToday(app, other)).used).toBe(0);
  });

  it('counts only the accepted send when two arrive for the same chat', async () => {
    const { app } = limitedApp(5);
    const token = await register(app, 'same-chat@example.com');
    await send(app, token);
    const body = { content: 'Again', conversationId: (await ChatModel.findOne())!.id };

    // Holds the first send inside the count, which is when the second one arrives.
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const consume = dailyUsageDAO.consume.bind(dailyUsageDAO);
    const spy = vi.spyOn(dailyUsageDAO, 'consume').mockImplementationOnce(async (...args) => {
      await gate;
      return consume(...args);
    });

    const first = send(app, token, body).then((response) => response);
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    const second = await send(app, token, body);
    release();

    expect((await first).status).toBe(200);
    expect(second.status).toBe(409);
    expect((await usedToday(app, token)).used).toBe(2);
  });

  it('frees the chat again when a send is refused at the limit', async () => {
    const { app } = limitedApp(1);
    const token = await register(app, 'release@example.com');
    await send(app, token);
    const body = { content: 'Again', conversationId: (await ChatModel.findOne())!.id };

    expect((await send(app, token, body)).status).toBe(429);
    // A guard that was never released would answer 409 here.
    expect((await send(app, token, body)).status).toBe(429);
  });
});
