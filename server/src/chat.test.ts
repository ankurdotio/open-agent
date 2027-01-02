import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AIMessage, SystemMessage, ToolMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { BASE_SYSTEM_PROMPT, buildAgent } from './agent/agent.js';
import { buildFollowUpAgent } from './agent/followUpAgent.js';
import { RESPONSE_STYLES } from './agent/responseStyles.js';
import { buildTitleAgent } from './agent/titleAgent.js';
import { buildTranslationAgent } from './agent/translateAgent.js';
import { createApp } from './app.js';
import { ChatModel } from './models/chat.model.js';
import { MessageModel } from './models/message.model.js';
import { UserModel } from './models/user.model.js';
import { ScriptedModel } from './test/scriptedModel.js';
import { messageDAO, MessageDAO } from './DAO/message.dao.js';

let mongo: MongoMemoryServer;

/** A follow-up agent with no scripted replies, so tests never reach a real model and send no suggestions. */
const noFollowUps = () => buildFollowUpAgent(new ScriptedModel([]));

/** Creates an app whose reply and title agents return scripted messages. */
function scriptedApp(
  replies: AIMessage[],
  titles: AIMessage[] = [],
  beforeGenerate?: (responseIndex: number) => Promise<void>,
  styles?: string[],
) {
  const model = new ScriptedModel(replies, beforeGenerate);
  return createApp({
    buildAgent: (_model, disabledTools, style) => {
      if (style) styles?.push(style);
      return buildAgent(model, disabledTools);
    },
    buildTitleAgent: () => buildTitleAgent(new ScriptedModel(titles)),
    buildFollowUpAgent: noFollowUps,
  });
}

/** Creates an app that records the system prompt and disabled tools used for every reply. */
function promptRecordingApp() {
  const prompts: string[] = [];
  const disabledTools: string[][] = [];
  const app = createApp({
    buildAgent: (_model, disabled = [], style) => {
      const model = new ScriptedModel(Array.from({ length: 5 }, () => new AIMessage('Hello')));
      const generate = model._generate.bind(model);
      vi.spyOn(model, '_generate').mockImplementation((messages, ...rest) => {
        prompts.push(messages[0]!.text);
        disabledTools.push([...disabled]);
        return generate(messages, ...rest);
      });
      return buildAgent(model, disabled, style);
    },
    buildTitleAgent: () =>
      buildTitleAgent(new ScriptedModel(Array.from({ length: 5 }, () => new AIMessage('Title')))),
  });
  return { app, prompts, disabledTools };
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

  beforeEach(() => {
    // Most tests use a follow-up agent that fails on purpose; keep its warning out of the test output.
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all([ChatModel.deleteMany({}), MessageModel.deleteMany({}), UserModel.deleteMany({})]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo?.stop();
  });

  it('translates an assistant message once and returns the saved translation on later requests', async () => {
    const model = new ScriptedModel([new AIMessage('नमस्ते')]);
    const generate = vi.spyOn(model, '_generate');
    const app = createApp({
      buildTranslationAgent: () => buildTranslationAgent(model),
    });
    const token = await register(app, 'translate-cache@example.com');
    const owner = await UserModel.findOne({ email: 'translate-cache@example.com' });
    const chat = await ChatModel.create({ userId: owner!._id });
    const message = await MessageModel.create({
      chatId: chat._id,
      userId: owner!._id,
      role: 'assistant',
      content: 'Hello **world**',
    });
    const path = `/api/conversation/${chat._id}/messages/${message._id}/translate`;

    const first = await request(app)
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send({ language: 'hi' });
    const second = await request(app)
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send({ language: 'hi' });
    const listed = await request(app)
      .get(`/api/conversation/${chat._id}/messages`)
      .set('Authorization', `Bearer ${token}`);

    expect(first.status).toBe(200);
    expect(first.body.data).toEqual({ language: 'hi', translation: 'नमस्ते' });
    expect(second.body.data).toEqual(first.body.data);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(listed.body.data.messages[0].translations).toEqual({ hi: 'नमस्ते' });
  });

  it('rejects an unsupported translation language', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'translate-invalid@example.com');
    const owner = await UserModel.findOne({ email: 'translate-invalid@example.com' });
    const chat = await ChatModel.create({ userId: owner!._id });
    const message = await MessageModel.create({
      chatId: chat._id,
      userId: owner!._id,
      role: 'assistant',
      content: 'Hello',
    });

    const response = await request(app)
      .post(`/api/conversation/${chat._id}/messages/${message._id}/translate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ language: 'fr' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns not found for another user’s assistant message', async () => {
    const app = scriptedApp([]);
    await register(app, 'translate-owner@example.com');
    const otherToken = await register(app, 'translate-other@example.com');
    const owner = await UserModel.findOne({ email: 'translate-owner@example.com' });
    const ownerChat = await ChatModel.create({ userId: owner!._id });
    const message = await MessageModel.create({
      chatId: ownerChat._id,
      userId: owner!._id,
      role: 'assistant',
      content: 'Private answer',
    });

    const response = await request(app)
      .post(`/api/conversation/${ownerChat._id}/messages/${message._id}/translate`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ language: 'hi' });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('CONVERSATION_NOT_FOUND');
  });

  it('returns not found for a user message in the caller’s conversation', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'translate-user-message@example.com');
    const owner = await UserModel.findOne({ email: 'translate-user-message@example.com' });
    const chat = await ChatModel.create({ userId: owner!._id });
    const message = await MessageModel.create({
      chatId: chat._id,
      userId: owner!._id,
      role: 'user',
      content: 'Do not translate this prompt',
    });

    const response = await request(app)
      .post(`/api/conversation/${chat._id}/messages/${message._id}/translate`)
      .set('Authorization', `Bearer ${token}`)
      .send({ language: 'hi' });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('MESSAGE_NOT_FOUND');
  });

  it('saves initial tool settings and uses the saved settings on later replies', async () => {
    const settings: string[][] = [];
    const app = createApp({
      buildAgent: (_model, disabledTools = []) => {
        settings.push([...disabledTools]);
        return buildAgent(
          new ScriptedModel(Array.from({ length: 4 }, () => new AIMessage('Hello'))),
          disabledTools,
        );
      },
      buildTitleAgent: () =>
        buildTitleAgent(new ScriptedModel([new AIMessage('Greeting'), new AIMessage('Another')])),
      buildFollowUpAgent: noFollowUps,
    });
    const token = await register(app, 'tool-settings@example.com');
    const first = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hi', disabledTools: ['calculator'] });
    const chatId = conversationIdFrom(first.text);
    expect(first.status).toBe(200);
    expect((await ChatModel.findById(chatId))?.disabledTools).toEqual(['calculator']);
    const other = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Another chat' });
    const otherChatId = conversationIdFrom(other.text);
    expect((await ChatModel.findById(otherChatId))?.disabledTools).toEqual([]);

    const updated = await request(app)
      .patch(`/api/conversation/${chatId}/tools`)
      .set('Authorization', `Bearer ${token}`)
      .send({ disabledTools: ['current_time'] });
    expect(updated.status).toBe(200);
    expect(updated.body.data.conversation.disabledTools).toEqual(['current_time']);
    const second = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Again', conversationId: chatId });
    const continuedOther = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Continue', conversationId: otherChatId });
    expect(second.text).toContain('event: done');
    expect(continuedOther.text).toContain('event: done');
    // The all-enabled agent is cached and reused for the second chat.
    expect(settings).toEqual([['calculator'], [], ['current_time']]);
  });

  it('rejects unknown tool names and prevents changes to another user’s chat', async () => {
    const app = scriptedApp([]);
    await register(app, 'tools-owner@example.com');
    const otherToken = await register(app, 'tools-other@example.com');
    const owner = await UserModel.findOne({ email: 'tools-owner@example.com' });
    const chat = await ChatModel.create({ userId: owner?._id });
    const invalid = await request(app)
      .patch(`/api/conversation/${chat._id}/tools`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ disabledTools: ['unknown_tool'] });
    const forbidden = await request(app)
      .patch(`/api/conversation/${chat._id}/tools`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ disabledTools: ['calculator'] });
    const invalidStart = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ content: 'Hi', disabledTools: ['unknown_tool'] });
    expect(invalid.status).toBe(400);
    expect(invalidStart.status).toBe(400);
    expect(forbidden.status).toBe(404);
    expect((await ChatModel.findById(chat._id))?.disabledTools).toEqual([]);
  });

  it('starts a chat with the chosen style and keeps using it for later replies', async () => {
    const { app, prompts } = promptRecordingApp();
    const token = await register(app, 'style@example.com');
    const send = (body: object) =>
      request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`).send(body);

    const concise = await send({ content: 'Hi', style: 'concise' });
    const conciseId = conversationIdFrom(concise.text);
    const plain = await send({ content: 'Hi' });
    const plainId = conversationIdFrom(plain.text);
    await send({ content: 'Again', conversationId: conciseId });
    await send({ content: 'Again', conversationId: plainId });

    expect((await ChatModel.findById(conciseId))?.style).toBe('concise');
    expect((await ChatModel.findById(plainId))?.style).toBe('default');
    expect(prompts).toHaveLength(4);
    expect(prompts[0]).toContain(RESPONSE_STYLES.concise);
    expect(prompts[1]).not.toContain(RESPONSE_STYLES.concise);
    expect(prompts[2]).toBe(prompts[0]);
    expect(prompts[3]).toBe(prompts[1]);
  });

  it('regenerates an answer in the current style of the chat', async () => {
    const { app, prompts } = promptRecordingApp();
    const token = await register(app, 'style-regenerate@example.com');
    const authorization = { Authorization: `Bearer ${token}` };

    const first = await request(app)
      .post('/api/conversation')
      .set(authorization)
      .send({ content: 'Hi', style: 'concise' });
    const url = `/api/conversation/${conversationIdFrom(first.text)}`;
    const sameStyle = await request(app).post(`${url}/regenerate`).set(authorization);
    await request(app).patch(`${url}/style`).set(authorization).send({ style: 'detailed' });
    const newStyle = await request(app).post(`${url}/regenerate`).set(authorization);

    expect(sameStyle.text).toContain('event: done');
    expect(newStyle.text).toContain('event: done');
    expect(prompts).toHaveLength(3);
    expect(prompts[0]).toContain(RESPONSE_STYLES.concise);
    expect(prompts[1]).toBe(prompts[0]);
    expect(prompts[2]).toContain(RESPONSE_STYLES.detailed);
  });

  it('changes the style of an owned chat and uses it for the next reply', async () => {
    const { app, prompts } = promptRecordingApp();
    const token = await register(app, 'style-change@example.com');
    const send = (body: object) =>
      request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`).send(body);
    const chatId = conversationIdFrom((await send({ content: 'Hi' })).text);

    for (const style of ['detailed', 'friendly', 'default'] as const) {
      const before = await ChatModel.findById(chatId);
      const updated = await request(app)
        .patch(`/api/conversation/${chatId}/style`)
        .set('Authorization', `Bearer ${token}`)
        .send({ style });
      expect(updated.status).toBe(200);
      expect(updated.body).toMatchObject({ success: true, data: { conversation: { id: chatId, style } } });
      // Picking a style is not chat activity, so it must not reorder the sidebar.
      expect(updated.body.data.conversation.updatedAt).toBe(before!.updatedAt.toISOString());
      await send({ content: 'Again', conversationId: chatId });
    }

    expect(prompts[1]).toBe(`${prompts[0]}\n${RESPONSE_STYLES.detailed}`);
    expect(prompts[2]).toBe(`${prompts[0]}\n${RESPONSE_STYLES.friendly}`);
    expect(prompts[3]).toBe(prompts[0]);
  });

  it('does not allow another user, or a signed-out user, to change a chat style', async () => {
    const { app } = promptRecordingApp();
    await register(app, 'style-owner@example.com');
    const otherToken = await register(app, 'style-other@example.com');
    const owner = await UserModel.findOne({ email: 'style-owner@example.com' });
    const chat = await ChatModel.create({ userId: owner!._id });
    const url = `/api/conversation/${chat._id}/style`;

    const other = await request(app)
      .patch(url)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ style: 'concise' });
    const signedOut = await request(app).patch(url).send({ style: 'concise' });

    expect(other.status).toBe(404);
    expect(other.body.error.code).toBe('CONVERSATION_NOT_FOUND');
    expect(signedOut.status).toBe(401);
    expect((await ChatModel.findById(chat._id))?.style).toBe('default');
  });

  it('applies the style together with disabled tools', async () => {
    const { app, prompts, disabledTools } = promptRecordingApp();
    const token = await register(app, 'style-tools@example.com');

    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hi', style: 'friendly', disabledTools: ['calculator'] });

    expect(response.text).toContain('event: done');
    expect(prompts[0]).toContain(RESPONSE_STYLES.friendly);
    expect(disabledTools[0]).toEqual(['calculator']);
  });

  it('treats chats saved before styles existed as default', async () => {
    const { app, prompts } = promptRecordingApp();
    const token = await register(app, 'old-chat@example.com');
    const user = await UserModel.findOne({ email: 'old-chat@example.com' });
    const { insertedId } = await ChatModel.collection.insertOne({
      userId: user!._id,
      title: 'Old chat',
      createdAt: new Date(),
      updatedAt: new Date(),
    } as never);

    const list = await request(app).get('/api/conversation').set('Authorization', `Bearer ${token}`);
    const reply = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hi', conversationId: insertedId.toString() });

    expect(list.body.data.conversations[0].style).toBe('default');
    expect(reply.text).toContain('event: done');
    expect(prompts[0]).toContain('never invent numbers.');
    expect(prompts[0]).not.toContain(RESPONSE_STYLES.friendly);
  });

  it('rejects an invalid first style, or a style sent for an existing chat, without saving anything', async () => {
    const { app, prompts } = promptRecordingApp();
    const token = await register(app, 'style-invalid@example.com');
    const user = await UserModel.findOne({ email: 'style-invalid@example.com' });
    const chat = await ChatModel.create({ userId: user!._id });
    const send = (body: object) =>
      request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`).send(body);

    const invalid = await send({ content: 'Hi', style: 'pirate' });
    const existing = await send({ content: 'Hi', style: 'concise', conversationId: chat._id.toString() });

    expect(invalid.status).toBe(400);
    expect(existing.status).toBe(400);
    expect(await ChatModel.countDocuments()).toBe(1);
    expect(await MessageModel.countDocuments()).toBe(0);
    expect((await ChatModel.findById(chat._id))?.style).toBe('default');
    expect(prompts).toHaveLength(0);
  });

  it('starts a conversation, streams the reply, saves both messages, and saves the AI title', async () => {
    const titleModel = new ScriptedModel([new AIMessage('"Title: The Ultimate Answer."')]);
    const titleSpy = vi.spyOn(titleModel, '_generate');

    const app = createApp({
      buildAgent: () => buildAgent(new ScriptedModel([new AIMessage('The answer is 42.')])),
      buildTitleAgent: () => buildTitleAgent(titleModel),
      buildFollowUpAgent: noFollowUps,
    });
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
    expect(titleSpy).toHaveBeenCalledTimes(1);

    const titleMessages = titleSpy.mock.calls[0][0];

    expect(titleMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          content: 'User: What is the answer?\nAssistant: The answer is 42.',
        }),
      ]),
    );
  });

  it("adds each user's saved preferences to the prompt the model receives, and nothing when empty", async () => {
    const replyModel = new ScriptedModel([new AIMessage('Short answer.'), new AIMessage('Plain answer.')]);
    const replySpy = vi.spyOn(replyModel, '_generate');
    const app = createApp({
      // Pass the per-request extra prompt through, like the real buildAgent does.
      buildAgent: (_model, disabledTools, style, extraPrompt) =>
        buildAgent(replyModel, disabledTools, style, extraPrompt),
      buildTitleAgent: () => buildTitleAgent(new ScriptedModel([new AIMessage('A title'), new AIMessage('Another')])),
    });
    const withPreferences = await register(app, 'prefs-chat@example.com');
    const withoutPreferences = await register(app, 'plain-chat@example.com');
    await request(app)
      .put('/api/auth/me/instructions')
      .set('Authorization', `Bearer ${withPreferences}`)
      .send({ about: 'I am a student in Pune.', style: 'Keep answers short.' })
      .expect(200);

    await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${withPreferences}`)
      .send({ content: 'Explain Docker.' })
      .expect(200);
    await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${withoutPreferences}`)
      .send({ content: 'Explain Docker.' })
      .expect(200);

    const systemPrompt = (call: number) =>
      (replySpy.mock.calls[call][0] as BaseMessage[]).find((message) => SystemMessage.isInstance(message))?.text ?? '';
    expect(systemPrompt(0).startsWith(BASE_SYSTEM_PROMPT)).toBe(true);
    expect(systemPrompt(0)).toContain('provided by the user, not by the system');
    expect(systemPrompt(0)).toContain('I am a student in Pune.');
    expect(systemPrompt(0)).toContain('Keep answers short.');
    // The second user saved nothing, so they get only the base prompt and never the first user's preferences.
    expect(systemPrompt(1)).toBe(BASE_SYSTEM_PROMPT);
  });

  it('uses the chat style and saved instructions together in replies and regenerated answers', async () => {
    const replyModel = new ScriptedModel([new AIMessage('First answer.'), new AIMessage('Second answer.')]);
    const replySpy = vi.spyOn(replyModel, '_generate');
    const app = createApp({
      buildAgent: (_model, disabledTools, style, extraPrompt) =>
        buildAgent(replyModel, disabledTools, style, extraPrompt),
      buildTitleAgent: () => buildTitleAgent(new ScriptedModel([new AIMessage('A title')])),
    });
    const token = await register(app, 'style-and-prefs@example.com');
    await request(app)
      .put('/api/auth/me/instructions')
      .set('Authorization', `Bearer ${token}`)
      .send({ about: 'I am a student in Pune.', style: '' })
      .expect(200);

    const first = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Explain Docker.', style: 'concise' })
      .expect(200);
    await request(app)
      .post(`/api/conversation/${conversationIdFrom(first.text)}/regenerate`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // Call 0 is the normal reply and call 1 is the regenerated answer.
    expect(replySpy).toHaveBeenCalledTimes(2);
    for (const [messages] of replySpy.mock.calls) {
      const prompt = (messages as BaseMessage[]).find((message) => SystemMessage.isInstance(message))?.text ?? '';
      expect(prompt.startsWith(`${BASE_SYSTEM_PROMPT}\n${RESPONSE_STYLES.concise}\n\n`)).toBe(true);
      expect(prompt).toContain('I am a student in Pune.');
    }
  });

  it('generates a title from the first user message after a successful retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const titleModel = new ScriptedModel([new AIMessage('Docker Networking')]);
    const titleSpy = vi.spyOn(titleModel, '_generate');
    const replyModel = new ScriptedModel([new AIMessage('Docker containers communicate through networks.')]);

    vi.spyOn(replyModel, '_generate').mockRejectedValueOnce(new Error('Simulated assistant failure'));

    const app = createApp({
      buildAgent: () => buildAgent(replyModel),
      buildTitleAgent: () => buildTitleAgent(titleModel),
      buildFollowUpAgent: noFollowUps,
    });

    const token = await register(app, 'retry-title@example.com');
    const first = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Explain Docker networking.' });

    const chatId = conversationIdFrom(first.text);
    expect(first.text).toContain('event: error');
    expect(first.text).not.toContain('event: done');
    expect(first.text).not.toContain('event: title');
    expect(titleSpy).not.toHaveBeenCalled();

    expect((await ChatModel.findById(chatId))?.title).toBe('New chat');

    const second = await request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`).send({
      content: 'Please try again.',
      conversationId: chatId,
    });

    expect(second.text).toContain('event: done');
    expect(second.text).toContain('event: title');
    expect(titleSpy).toHaveBeenCalledTimes(1);
    expect((await ChatModel.findById(chatId))?.title).toBe('Docker Networking');

    const titleMessages = titleSpy.mock.calls[0][0];

    expect(titleMessages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          content:
            'User: Explain Docker networking.\nAssistant: Docker containers communicate through networks.',
        }),
      ]),
    );
  });

  it('sends follow-up suggestions with the conversation and message ids after the done event', async () => {
    const followUpModel = new ScriptedModel([new AIMessage('1. Why 42?\n2. Who asked first?\n3. Is it a joke?\n4. One more?')]);
    const followUpSpy = vi.spyOn(followUpModel, '_generate');
    const app = createApp({
      buildAgent: () => buildAgent(new ScriptedModel([new AIMessage('The answer is 42.')])),
      buildTitleAgent: () => buildTitleAgent(new ScriptedModel([new AIMessage('Answer')])),
      buildFollowUpAgent: () => buildFollowUpAgent(followUpModel),
    });
    const token = await register(app, 'follow-up@example.com');
    const response = await request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`)
      .send({ content: 'What is the answer?' });
    const chatId = conversationIdFrom(response.text);
    const assistant = await MessageModel.findOne({ chatId, role: 'assistant' }).lean();
    const messageId = String(assistant?._id);

    expect(response.text).toContain(
      `event: suggestions\ndata: {"conversationId":"${chatId}","messageId":"${messageId}",`
      + '"suggestions":["Why 42?","Who asked first?","Is it a joke?"]}',
    );
    expect(response.text.indexOf('event: done')).toBeLessThan(response.text.indexOf('event: suggestions'));
    expect(followUpSpy.mock.calls[0][0].at(-1)?.content).toBe('User: What is the answer?\nAssistant: The answer is 42.');
    expect(Object.keys(assistant ?? {})).not.toContain('suggestions');
  });

  it('accepts the next message while follow-up suggestions are still loading', async () => {
    let markSuggestionsStarted!: () => void;
    let releaseSuggestions!: () => void;
    const suggestionsStarted = new Promise<void>((resolve) => { markSuggestionsStarted = resolve; });
    const suggestionsGate = new Promise<void>((resolve) => { releaseSuggestions = resolve; });
    const followUpModel = new ScriptedModel([new AIMessage('1. One?'), new AIMessage('1. Two?')]);
    const generate = followUpModel._generate.bind(followUpModel);
    vi.spyOn(followUpModel, '_generate').mockImplementationOnce(async (...args) => {
      markSuggestionsStarted();
      await suggestionsGate;
      return generate(...args);
    });
    const app = createApp({
      buildAgent: () => buildAgent(new ScriptedModel([new AIMessage('First.'), new AIMessage('Second.')])),
      buildTitleAgent: () => buildTitleAgent(new ScriptedModel([new AIMessage('Title'), new AIMessage('Title')])),
      buildFollowUpAgent: () => buildFollowUpAgent(followUpModel),
    });
    const token = await register(app, 'follow-up-guard@example.com');
    const first = request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hello' }).then((response) => response);
    await suggestionsStarted;

    try {
      const chat = await ChatModel.findOne();
      const second = await request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`)
        .send({ content: 'Again', conversationId: String(chat?._id) });

      expect(second.status).toBe(200);
      expect(second.text).toContain('Second.');
    } finally {
      releaseSuggestions();
    }
    expect((await first).text).toContain('event: suggestions');
  });

  it('still finishes the reply without suggestions when the follow-up agent gives bad output or fails', async () => {
    const app = createApp({
      buildAgent: () => buildAgent(new ScriptedModel([new AIMessage('First.'), new AIMessage('Second.')])),
      buildTitleAgent: () => buildTitleAgent(new ScriptedModel([new AIMessage('Title')])),
      buildFollowUpAgent: () => buildFollowUpAgent(new ScriptedModel([new AIMessage('Sure, happy to help!')])),
    });
    const token = await register(app, 'follow-up-fail@example.com');
    const badOutput = await request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hello' });
    const failure = await request(app).post('/api/conversation').set('Authorization', `Bearer ${token}`)
      .send({ content: 'Again', conversationId: conversationIdFrom(badOutput.text) });

    for (const response of [badOutput, failure]) {
      expect(response.status).toBe(200);
      expect(response.text).toContain('event: done');
      expect(response.text).not.toContain('event: suggestions');
      expect(response.text).not.toContain('event: error');
    }
    expect(console.warn).toHaveBeenCalledTimes(2);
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
    expect(get.body.data.conversation).toMatchObject({
      id: chatId,
      title: 'Greeting',
    });
    expect(messages.body.data.messages).toHaveLength(2);
    expect(hidden.status).toBe(404);
    expect(hidden.body.error.code).toBe('CONVERSATION_NOT_FOUND');
    expect(hijack.status).toBe(404);
    expect(hijack.body.error.code).toBe('CONVERSATION_NOT_FOUND');
    expect(await MessageModel.countDocuments({ content: 'Let me in' })).toBe(0);
  });

  it('searches messages across conversations and isolates results by user', async () => {
    const app = scriptedApp([]);
    const ownerToken = await register(app, 'search-owner@example.com');
    await register(app, 'search-other@example.com');
    const owner = await UserModel.findOne({ email: 'search-owner@example.com' });
    const other = await UserModel.findOne({ email: 'search-other@example.com' });

    const ownerChat = await ChatModel.create({
      userId: owner!._id,
      title: 'Owner Project',
    });

    const otherChat = await ChatModel.create({
      userId: other!._id,
      title: 'Other Project',
    });

    await MessageModel.create({
      chatId: ownerChat._id,
      userId: owner!._id,
      role: 'user',
      content: 'OpenAI integration needs testing',
    });

    await MessageModel.create({
      chatId: otherChat._id,
      userId: other!._id,
      role: 'user',
      content: 'OpenAI integration needs testing',
    });

    await MessageModel.init();

    const response = await request(app)
      .get('/api/conversation/search')
      .query({ q: 'OpenAI (integration)!' })
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(response.status).toBe(200);
    expect(response.body.data.results).toHaveLength(1);
    expect(response.body.data.results[0]).toMatchObject({
      chatId: ownerChat._id.toString(),
      chatTitle: 'Owner Project',
      messageId: expect.any(String),
      snippet: 'OpenAI integration needs testing',
    });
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

  it('pins and unpins an owned conversation and lists pinned conversations first', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'pin@example.com');
    const user = await UserModel.findOne({ email: 'pin@example.com' });

    const olderChat = await ChatModel.create({
      userId: user!._id,
      title: 'Older chat',
    });

    const newerChat = await ChatModel.create({
      userId: user!._id,
      title: 'Newer chat',
    });

    const olderActivity = new Date('2026-01-01T00:00:00.000Z');
    const newerActivity = new Date('2026-01-02T00:00:00.000Z');

    await ChatModel.updateOne(
      { _id: olderChat._id },
      { $set: { updatedAt: olderActivity } },
      { timestamps: false },
    );

    await ChatModel.updateOne(
      { _id: newerChat._id },
      { $set: { updatedAt: newerActivity } },
      { timestamps: false },
    );

    const originalUpdatedAt = (await ChatModel.findById(olderChat._id))!.updatedAt;

    // Pin the newer-activity chat first.
    const pinNewerChat = await request(app)
      .patch(`/api/conversation/${newerChat._id}/pin`)
      .set('Authorization', `Bearer ${token}`)
      .send({ pinned: true });

    expect(pinNewerChat.status).toBe(200);

    // Ensure the second pin receives a later timestamp.
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Pin the older-activity chat more recently.
    const pin = await request(app)
      .patch(`/api/conversation/${olderChat._id}/pin`)
      .set('Authorization', `Bearer ${token}`)
      .send({ pinned: true });

    expect(pin.status).toBe(200);
    expect(pin.body.data.conversation.pinnedAt).toBeTruthy();

    const pinnedChat = await ChatModel.findById(olderChat._id);

    expect(pinnedChat?.updatedAt.getTime()).toBe(originalUpdatedAt.getTime());

    const list = await request(app).get('/api/conversation').set('Authorization', `Bearer ${token}`);

    expect(list.body.data.conversations.map((chat: { id: string }) => chat.id)).toEqual([
      olderChat._id.toString(),
      newerChat._id.toString(),
    ]);

    const unpin = await request(app)
      .patch(`/api/conversation/${olderChat._id}/pin`)
      .set('Authorization', `Bearer ${token}`)
      .send({ pinned: false });

    expect(unpin.status).toBe(200);
    expect(unpin.body.data.conversation.pinnedAt).toBeNull();

    const updatedList = await request(app).get('/api/conversation').set('Authorization', `Bearer ${token}`);

    expect(updatedList.body.data.conversations.map((chat: { id: string }) => chat.id)).toEqual([
      newerChat._id.toString(),
      olderChat._id.toString(),
    ]);
  });

  it('does not allow another user to pin a conversation', async () => {
    const app = scriptedApp([]);
    const ownerToken = await register(app, 'pin-owner@example.com');
    const otherToken = await register(app, 'pin-other@example.com');

    const owner = await UserModel.findOne({ email: 'pin-owner@example.com' });
    const chat = await ChatModel.create({
      userId: owner!._id,
      title: 'Private conversation',
    });

    const response = await request(app)
      .patch(`/api/conversation/${chat._id}/pin`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ pinned: true });

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('CONVERSATION_NOT_FOUND');
    expect((await ChatModel.findById(chat._id))?.pinnedAt).toBeNull();

    const ownerList = await request(app)
      .get('/api/conversation')
      .set('Authorization', `Bearer ${ownerToken}`);

    expect(ownerList.body.data.conversations).toHaveLength(1);
  });

  it('rejects invalid pin values', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'invalid-pin@example.com');
    const user = await UserModel.findOne({ email: 'invalid-pin@example.com' });
    const chat = await ChatModel.create({ userId: user!._id });

    const response = await request(app)
      .patch(`/api/conversation/${chat._id}/pin`)
      .set('Authorization', `Bearer ${token}`)
      .send({ pinned: 'invalid' });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect((await ChatModel.findById(chat._id))?.pinnedAt).toBeNull();
  });

  it('does not overwrite a manual rename while automatic title generation is pending', async () => {
    let markTitleStarted!: () => void;
    const titleStarted = new Promise<void>((resolve) => {
      markTitleStarted = resolve;
    });

    let releaseTitle!: () => void;
    const titleGate = new Promise<void>((resolve) => {
      releaseTitle = resolve;
    });

    const titleModel = new ScriptedModel([new AIMessage('Automatic Title')]);
    const originalGenerate = titleModel._generate.bind(titleModel);
    const titleSpy = vi
      .spyOn(titleModel, '_generate')
      .mockImplementation(async (messages, options, runManager) => {
        markTitleStarted();
        await titleGate;
        return originalGenerate(messages, options, runManager);
      });

    const app = createApp({
      buildAgent: () => buildAgent(new ScriptedModel([new AIMessage('Here is your answer.')])),
      buildTitleAgent: () => buildTitleAgent(titleModel),
      buildFollowUpAgent: noFollowUps,
    });

    const token = await register(app, 'delayed-title@example.com');

    const responsePromise = request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Explain Docker.' })
      .then((response) => response);

    // Wait until automatic title generation has started.
    await titleStarted;

    const chatId = (await ChatModel.findOne({}))!._id.toString();

    const rename = await request(app)
      .patch(`/api/conversation/${chatId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ title: 'My Manual Title' });

    expect(rename.status).toBe(200);

    // Allow automatic title generation to finish.
    releaseTitle();

    const response = await responsePromise;
    const savedChat = await ChatModel.findById(chatId);

    expect(titleSpy).toHaveBeenCalledTimes(1);
    expect(response.text).toContain('event: done');
    expect(response.text).not.toContain('event: title');
    expect(savedChat?.title).toBe('My Manual Title');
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


  it('filters active and archived conversations by default and via the archived query parameter', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'archive-list@example.com');
    const user = await UserModel.findOne({ email: 'archive-list@example.com' });
    await ChatModel.create({ userId: user?._id, title: 'Active chat' });
    await ChatModel.create({ userId: user?._id, title: 'Archived chat', archivedAt: new Date() });

    const defaultList = await request(app).get('/api/conversation').set('Authorization', `Bearer ${token}`);
    const activeList = await request(app).get('/api/conversation?archived=false').set('Authorization', `Bearer ${token}`);
    const archivedList = await request(app).get('/api/conversation?archived=true').set('Authorization', `Bearer ${token}`);

    expect(defaultList.status).toBe(200);
    expect(defaultList.body.data.conversations.map((c: { title: string }) => c.title)).toEqual(['Active chat']);
    expect(activeList.status).toBe(200);
    expect(activeList.body.data.conversations.map((c: { title: string }) => c.title)).toEqual(['Active chat']);
    expect(archivedList.status).toBe(200);
    expect(archivedList.body.data.conversations.map((c: { title: string }) => c.title)).toEqual(['Archived chat']);
  });

  it('rejects invalid archived query values on conversation listing', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'invalid-archive-query@example.com');

    const invalid = await request(app).get('/api/conversation?archived=maybe').set('Authorization', `Bearer ${token}`);
    const empty = await request(app).get('/api/conversation?archived=').set('Authorization', `Bearer ${token}`);

    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
    expect(invalid.body.error.details).toContainEqual({
      field: 'archived',
      message: 'archived must be "true" or "false"',
    });
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('archives and unarchives an owned conversation', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'archive-toggle@example.com');
    const user = await UserModel.findOne({ email: 'archive-toggle@example.com' });
    const chat = await ChatModel.create({ userId: user?._id });

    const archived = await request(app)
      .patch(`/api/conversation/${chat._id}/archive`)
      .set('Authorization', `Bearer ${token}`)
      .send({ archived: true });

    expect(archived.status).toBe(200);
    expect(archived.body.data.conversation.archivedAt).toBeTruthy();
    expect((await ChatModel.findById(chat._id))?.archivedAt).toBeInstanceOf(Date);

    const unarchived = await request(app)
      .patch(`/api/conversation/${chat._id}/archive`)
      .set('Authorization', `Bearer ${token}`)
      .send({ archived: false });

    expect(unarchived.status).toBe(200);
    expect(unarchived.body.data.conversation.archivedAt).toBeNull();
    expect((await ChatModel.findById(chat._id))?.archivedAt).toBeNull();
  });

  it('rejects non-boolean archived values when archiving a conversation', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'invalid-archive-body@example.com');
    const user = await UserModel.findOne({ email: 'invalid-archive-body@example.com' });
    const chat = await ChatModel.create({ userId: user?._id });

    const stringValue = await request(app)
      .patch(`/api/conversation/${chat._id}/archive`)
      .set('Authorization', `Bearer ${token}`)
      .send({ archived: 'true' });
    const missingValue = await request(app)
      .patch(`/api/conversation/${chat._id}/archive`)
      .set('Authorization', `Bearer ${token}`)
      .send({});

    expect(stringValue.status).toBe(400);
    expect(stringValue.body.error.code).toBe('VALIDATION_ERROR');
    expect(stringValue.body.error.details).toContainEqual({
      field: 'archived',
      message: 'archived must be a boolean',
    });
    expect(missingValue.status).toBe(400);
    expect(missingValue.body.error.code).toBe('VALIDATION_ERROR');
    expect((await ChatModel.findById(chat._id))?.archivedAt).toBeNull();
  });

  it('does not allow another user to archive or unarchive a conversation', async () => {
    const app = scriptedApp([]);
    await register(app, 'archive-owner@example.com');
    const otherToken = await register(app, 'archive-other@example.com');
    const user = await UserModel.findOne({ email: 'archive-owner@example.com' });
    const chat = await ChatModel.create({ userId: user?._id });

    const archiveAttempt = await request(app)
      .patch(`/api/conversation/${chat._id}/archive`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ archived: true });

    expect(archiveAttempt.status).toBe(404);
    expect(archiveAttempt.body).toMatchObject({
      success: false,
      error: { code: 'CONVERSATION_NOT_FOUND' },
    });
    expect((await ChatModel.findById(chat._id))?.archivedAt).toBeNull();

    await ChatModel.updateOne({ _id: chat._id }, { $set: { archivedAt: new Date() } });

    const unarchiveAttempt = await request(app)
      .patch(`/api/conversation/${chat._id}/archive`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ archived: false });

    expect(unarchiveAttempt.status).toBe(404);
    expect(unarchiveAttempt.body).toMatchObject({
      success: false,
      error: { code: 'CONVERSATION_NOT_FOUND' },
    });
    expect((await ChatModel.findById(chat._id))?.archivedAt).toBeInstanceOf(Date);
  });

  it('unarchives an archived conversation when a new message is sent to it', async () => {
    const app = scriptedApp([new AIMessage('Welcome back.')]);
    const token = await register(app, 'auto-unarchive@example.com');
    const user = await UserModel.findOne({ email: 'auto-unarchive@example.com' });
    const chat = await ChatModel.create({ userId: user?._id, title: 'Archived conversation' });

    await request(app)
      .patch(`/api/conversation/${chat._id}/archive`)
      .set('Authorization', `Bearer ${token}`)
      .send({ archived: true })
      .expect(200);

    const send = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Continue this chat', conversationId: chat._id.toString() });

    const updatedChat = await ChatModel.findById(chat._id);
    const activeList = await request(app).get('/api/conversation').set('Authorization', `Bearer ${token}`);

    expect(send.status).toBe(200);
    expect(send.text).toContain('event: done');
    expect(updatedChat?.archivedAt).toBeNull();
    expect(activeList.status).toBe(200);
    expect(activeList.body.data.conversations.map((c: { id: string }) => c.id)).toEqual([chat._id.toString()]);
  });

  it('preserves pinnedAt when archiving and unarchiving and sorts active and archived lists by pinnedAt', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'pinned-archive@example.com');
    const user = await UserModel.findOne({ email: 'pinned-archive@example.com' });
    const olderPinnedAt = new Date('2026-01-01T10:00:00.000Z');
    const newerPinnedAt = new Date('2026-01-02T10:00:00.000Z');

    await ChatModel.create({ userId: user?._id, title: 'Older pinned', pinnedAt: olderPinnedAt });
    const newerPinned = await ChatModel.create({ userId: user?._id, title: 'Newer pinned', pinnedAt: newerPinnedAt });
    await ChatModel.create({ userId: user?._id, title: 'Regular' });
    await ChatModel.create({ userId: user?._id, title: 'Archived regular', archivedAt: new Date('2026-01-03T10:00:00.000Z') });

    const initialActive = await request(app).get('/api/conversation').set('Authorization', `Bearer ${token}`);
    expect(initialActive.status).toBe(200);
    expect(initialActive.body.data.conversations.map((c: { title: string }) => c.title)).toEqual([
      'Newer pinned',
      'Older pinned',
      'Regular',
    ]);

    const archive = await request(app)
      .patch(`/api/conversation/${newerPinned._id}/archive`)
      .set('Authorization', `Bearer ${token}`)
      .send({ archived: true });

    expect(archive.status).toBe(200);
    expect(archive.body.data.conversation.archivedAt).toBeTruthy();
    expect(archive.body.data.conversation.pinnedAt).toBe(newerPinnedAt.toISOString());

    const activeAfterArchive = await request(app)
      .get('/api/conversation?archived=false')
      .set('Authorization', `Bearer ${token}`);
    expect(activeAfterArchive.status).toBe(200);
    expect(activeAfterArchive.body.data.conversations.map((c: { title: string }) => c.title)).toEqual([
      'Older pinned',
      'Regular',
    ]);

    const archivedList = await request(app)
      .get('/api/conversation?archived=true')
      .set('Authorization', `Bearer ${token}`);
    expect(archivedList.status).toBe(200);
    expect(archivedList.body.data.conversations.map((c: { title: string }) => c.title)).toEqual([
      'Newer pinned',
      'Archived regular',
    ]);

    const unarchive = await request(app)
      .patch(`/api/conversation/${newerPinned._id}/archive`)
      .set('Authorization', `Bearer ${token}`)
      .send({ archived: false });

    expect(unarchive.status).toBe(200);
    expect(unarchive.body.data.conversation.archivedAt).toBeNull();
    expect(unarchive.body.data.conversation.pinnedAt).toBe(newerPinnedAt.toISOString());

    const activeAfterUnarchive = await request(app)
      .get('/api/conversation')
      .set('Authorization', `Bearer ${token}`);
    expect(activeAfterUnarchive.status).toBe(200);
    expect(activeAfterUnarchive.body.data.conversations.map((c: { title: string }) => c.title)).toEqual([
      'Newer pinned',
      'Older pinned',
      'Regular',
    ]);
  });
  it('regenerates the latest assistant answer and replaces its token usage without creating another message', async () => {
    const app = scriptedApp(
      [
        new AIMessage({
          content: 'Original answer.',
          usage_metadata: {
            input_tokens: 12,
            output_tokens: 5,
            total_tokens: 17,
          },
        }),
        new AIMessage({
          content: 'Regenerated answer.',
          usage_metadata: {
            input_tokens: 20,
            output_tokens: 8,
            total_tokens: 28,
          },
        }),
      ],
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
    await MessageModel.updateOne(
      { _id: originalAssistantId },
      { $set: { 'translations.hi': 'पुराना अनुवाद' } },
    );

    expect(originalMessages[1].usage).toMatchObject({
      inputTokens: 12,
      outputTokens: 5,
    });
    await MessageModel.updateOne({ _id: originalAssistantId }, { rating: 'down', ratingReason: 'Too short' });

    const regenerated = await request(app)
      .post(`/api/conversation/${chatId}/regenerate`)
      .set('Authorization', `Bearer ${token}`);

    const messages = await MessageModel.find({ chatId }).sort({ createdAt: 1 });

    expect(regenerated.status).toBe(200);
    expect(regenerated.text).toContain('event: token');
    expect(regenerated.text).toContain('event: done');
    expect(regenerated.text).toContain('"usage":{"inputTokens":20,"outputTokens":8}');
    expect(messages).toHaveLength(2);
    expect(messages[0].content).toBe('Explain microservices.');
    expect(messages[1]._id.toString()).toBe(originalAssistantId);
    expect(messages[1].content).toBe('Regenerated answer.');
    expect(messages[1].usage).toMatchObject({
      inputTokens: 20,
      outputTokens: 8,
    });
    expect(messages[1].translations).toBeUndefined();
    // The feedback was about the replaced answer.
    expect(messages[1].rating).toBeNull();
    expect(messages[1].ratingReason).toBeUndefined();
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

  it('accepts only one concurrent send while the first message write is delayed', async () => {
    let markWriteStarted!: () => void;
    let releaseWrite!: () => void;

    const writeStarted = new Promise<void>((resolve) => {
      markWriteStarted = resolve;
    });

    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });

    const app = scriptedApp([
      new AIMessage('Initial reply.'),
      new AIMessage('First reply.'),
    ]);
    const token = await register(app, 'concurrent-send-write@example.com');

    const first = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Create a conversation.' });

    const chatId = conversationIdFrom(first.text);

    const originalCreate = MessageDAO.prototype.create;

    vi.spyOn(MessageDAO.prototype, 'create').mockImplementation(async function (
  this: MessageDAO,
  input,
) {
      if (input.role === 'user' && input.content === 'First concurrent message.') {
        markWriteStarted();
        await writeGate;
      }

      return originalCreate.call(this, input);
    });

    // Start the first request immediately.
    const firstSend = request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({
        conversationId: chatId,
        content: 'First concurrent message.',
      })
      .then((response) => response);

    // Wait until the first request reaches the delayed database write.
    await writeStarted;

    try {
      const secondSend = await request(app)
        .post('/api/conversation')
        .set('Authorization', `Bearer ${token}`)
        .send({
          conversationId: chatId,
          content: 'Second concurrent message.',
        });

      expect(secondSend.status).toBe(409);
      expect(secondSend.body.error.code).toBe('GENERATION_IN_PROGRESS');
    } finally {
      releaseWrite();
    }

    const firstResponse = await firstSend;

    const messages = await MessageModel.find({ chatId }).sort({
      createdAt: 1,
      _id: 1,
    });

    expect(firstResponse.status).toBe(200);
    expect(firstResponse.text).toContain('event: done');

    expect(messages).toHaveLength(4);
    expect(messages.map((message) => message.content)).toEqual([
      'Create a conversation.',
      'Initial reply.',
      'First concurrent message.',
      'First reply.',
    ]);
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
      createdAt: new Date('2026-01-01T10:00:00.000Z'),
    });

    await MessageModel.create({
      chatId: chat._id,
      userId: user?._id,
      role: 'assistant',
      content: 'First answer.',
      createdAt: new Date('2026-01-01T10:00:01.000Z'),
    });

    await MessageModel.create({
      chatId: chat._id,
      userId: user?._id,
      role: 'user',
      content: 'Second question.',
      createdAt: new Date('2026-01-01T10:00:02.000Z'),
    });

    const response = await request(app)
      .post(`/api/conversation/${chat._id}/regenerate`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('INVALID_REGENERATION');
    expect(await MessageModel.countDocuments({ chatId: chat._id })).toBe(3);
  });

  it('rejects regeneration when a newer user message shares the exact same createdAt timestamp', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'tied-regenerate@example.com');
    const user = await UserModel.findOne({ email: 'tied-regenerate@example.com' });
    const chat = await ChatModel.create({ userId: user?._id });
    const sameTime = new Date('2026-01-01T00:00:00.000Z');
    const id1 = new mongoose.Types.ObjectId('660000000000000000000001');
    const id2 = new mongoose.Types.ObjectId('660000000000000000000002');
    const id3 = new mongoose.Types.ObjectId('660000000000000000000003');

    // Insert out of _id order with identical timestamps to verify the _id tie-breaker deterministically.
    await MessageModel.collection.insertMany([
      {
        _id: id2,
        chatId: chat._id,
        userId: user!._id,
        role: 'assistant',
        content: 'First answer.',
        toolsUsed: [],
        createdAt: sameTime,
        updatedAt: sameTime,
      },
      {
        _id: id3,
        chatId: chat._id,
        userId: user!._id,
        role: 'user',
        content: 'Second question.',
        toolsUsed: [],
        createdAt: sameTime,
        updatedAt: sameTime,
      },
      {
        _id: id1,
        chatId: chat._id,
        userId: user!._id,
        role: 'user',
        content: 'First question.',
        toolsUsed: [],
        createdAt: sameTime,
        updatedAt: sameTime,
      },
    ]);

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
          usage_metadata: {
            input_tokens: 12,
            output_tokens: 3,
            total_tokens: 15,
          },
        }),
        new AIMessage({
          content: 'The result is 449.82.',
          usage_metadata: {
            input_tokens: 30,
            output_tokens: 7,
            total_tokens: 37,
          },
        }),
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

    expect(response.text).toContain(
      'event: tool\ndata: {"id":"tool-call","name":"calculator","status":"started"}',
    );
    expect(response.text).toContain(
      'event: tool\ndata: {"id":"tool-call","name":"calculator","status":"finished","input":"expression: 18 * 2499 / 100"}',
    );
    expect(response.text).toContain('"toolsUsed":["calculator"]');
    expect(response.text).toContain(
      '"toolSteps":[{"name":"calculator","input":"expression: 18 * 2499 / 100"}]',
    );
    expect(response.text).toContain('"usage":{"inputTokens":42,"outputTokens":10}');
    expect(assistant?.toolsUsed).toEqual(['calculator']);
    expect(assistant?.toolSteps.map((step) => ({ name: step.name, input: step.input }))).toEqual([
      { name: 'calculator', input: 'expression: 18 * 2499 / 100' },
    ]);
    expect(assistant?.usage).toMatchObject({ inputTokens: 42, outputTokens: 10 });
  });

  it('keeps transient attachment text out of streamed and saved tool steps', async () => {
    const attachmentText = '1234567890123456';
    const app = scriptedApp(
      [
        new AIMessage({
          content: '',
          tool_calls: [
            {
              name: 'calculator',
              args: { expression: `${attachmentText} + 1` },
              id: 'attachment-tool-call',
              type: 'tool_call',
            },
          ],
          usage_metadata: {
            input_tokens: 12,
            output_tokens: 3,
            total_tokens: 15,
          },
        }),
        new AIMessage({
          content: 'The attachment number was used.',
          usage_metadata: {
            input_tokens: 20,
            output_tokens: 5,
            total_tokens: 25,
          },
        }),
      ],
      [new AIMessage('Attachment Calculation')],
    );

    const token = await register(app, 'attachment-tool-steps@example.com');
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({
        content: 'Use the number from the attachment.',
        attachment: { name: 'numbers.txt', text: attachmentText },
      });
    const assistant = await MessageModel.findOne({
      chatId: conversationIdFrom(response.text),
      role: 'assistant',
    });

    expect(response.status).toBe(200);
    expect(response.text).toContain(
      '"status":"finished","input":"expression: [redacted]"}',
    );
    expect(response.text).toContain(
      '"toolSteps":[{"name":"calculator","input":"expression: [redacted]"}]',
    );
    expect(response.text).toContain('"usage":{"inputTokens":32,"outputTokens":8}');
    expect(response.text).not.toContain(attachmentText);
    expect(assistant?.toolsUsed).toEqual(['calculator']);
    expect(assistant?.toolSteps.map((step) => ({ name: step.name, input: step.input }))).toEqual([
      { name: 'calculator', input: 'expression: [redacted]' },
    ]);
    expect(assistant?.usage).toMatchObject({ inputTokens: 32, outputTokens: 8 });
  });

  it('preserves tool steps and usage when regenerating an answer in the current style', async () => {
    const styles: string[] = [];
    const app = scriptedApp(
      [
        new AIMessage({
          content: '',
          tool_calls: [
            {
              name: 'calculator',
              args: { expression: '1 + 1' },
              id: 'original-call',
              type: 'tool_call',
            },
          ],
          usage_metadata: {
            input_tokens: 10,
            output_tokens: 3,
            total_tokens: 13,
          },
        }),
        new AIMessage({
          content: 'The original answer is 2.',
          usage_metadata: {
            input_tokens: 15,
            output_tokens: 5,
            total_tokens: 20,
          },
        }),
        new AIMessage({
          content: '',
          tool_calls: [
            {
              name: 'calculator',
              args: { expression: '2 + 2' },
              id: 'regenerated-call',
              type: 'tool_call',
            },
          ],
          usage_metadata: {
            input_tokens: 20,
            output_tokens: 8,
            total_tokens: 28,
          },
        }),
        new AIMessage({
          content: 'The regenerated answer is 4.',
          usage_metadata: {
            input_tokens: 30,
            output_tokens: 9,
            total_tokens: 39,
          },
        }),
      ],
      [new AIMessage('"Arithmetic Check"')],
      undefined,
      styles,
    );
    const token = await register(app, 'tool-regenerate@example.com');

    const first = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Calculate 1 + 1.', style: 'concise' });
    const chatId = conversationIdFrom(first.text);
    const original = await MessageModel.findOne({ chatId, role: 'assistant' });

    expect(first.text).toContain(
      '"toolSteps":[{"name":"calculator","input":"expression: 1 + 1"}]',
    );
    expect(first.text).toContain('"usage":{"inputTokens":25,"outputTokens":8}');
    expect(original?.toolSteps.map((step) => ({ name: step.name, input: step.input }))).toEqual([
      { name: 'calculator', input: 'expression: 1 + 1' },
    ]);

    const styleUpdate = await request(app)
      .patch(`/api/conversation/${chatId}/style`)
      .set('Authorization', `Bearer ${token}`)
      .send({ style: 'detailed' });
    expect(styleUpdate.status).toBe(200);

    const regenerated = await request(app)
      .post(`/api/conversation/${chatId}/regenerate`)
      .set('Authorization', `Bearer ${token}`);
    const messages = await MessageModel.find({ chatId }).sort({ createdAt: 1 });
    const updated = messages[1];

    expect(regenerated.status).toBe(200);
    expect(styles).toEqual(['concise', 'detailed']);
    expect(regenerated.text).toContain(
      '"toolSteps":[{"name":"calculator","input":"expression: 2 + 2"}]',
    );
    expect(regenerated.text).toContain('"usage":{"inputTokens":50,"outputTokens":17}');
    expect(messages).toHaveLength(2);
    expect(updated._id.toString()).toBe(original?._id.toString());
    expect(updated.content).toBe('The regenerated answer is 4.');
    expect(updated.toolSteps.map((step) => ({ name: step.name, input: step.input }))).toEqual([
      { name: 'calculator', input: 'expression: 2 + 2' },
    ]);
    expect(updated.usage).toMatchObject({ inputTokens: 50, outputTokens: 17 });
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
      userId: user!._id,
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
    const branchMessages = await MessageModel.find({ chatId: branchId }).sort({ createdAt: 1, _id: 1 });
    const originalMessages = await MessageModel.find({ chatId: chat._id });

    expect(response.status).toBe(201);
    expect(response.body.data.conversation.title).toBe('Project discussion (branch)');
    expect(branchMessages.map((message) => message.content)).toEqual(['First message', 'Second message']);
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
        role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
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

  it('persists and streams exact token usage when usage_metadata is present', async () => {
    const app = scriptedApp(
      [
        new AIMessage({
          content: 'The answer is 42.',
          usage_metadata: {
            input_tokens: 12,
            output_tokens: 5,
            total_tokens: 17,
          },
        }),
      ],
      [new AIMessage('Exact Usage Test')],
    );

    const token = await register(app, 'usage-exact@example.com');
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'What is the answer?' });

    const chatId = conversationIdFrom(response.text);
    const messages = await MessageModel.find({ chatId }).sort({ createdAt: 1 });
    const [userMessage, assistantMessage] = messages;

    expect(response.status).toBe(200);
    expect(response.text).toContain('"usage":{"inputTokens":12,"outputTokens":5}');
    expect(userMessage.usage).toBeUndefined();
    expect(assistantMessage.usage).toMatchObject({
      inputTokens: 12,
      outputTokens: 5,
    });
  });

  it('persists and streams estimated token usage when usage_metadata is absent', async () => {
    const replyText = 'Hello without metadata.';
    const app = scriptedApp([new AIMessage(replyText)], [new AIMessage('Estimated Usage Test')]);

    const token = await register(app, 'usage-estimated@example.com');
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Say hello' });

    const chatId = conversationIdFrom(response.text);
    const assistant = await MessageModel.findOne({
      chatId,
      role: 'assistant',
    });

    expect(response.status).toBe(200);
    expect(response.text).toContain('"isEstimated":true');
    expect(assistant?.usage).toMatchObject({
      isEstimated: true,
    });
    expect(assistant?.usage?.outputTokens).toBe(Math.ceil(replyText.length / 4));
  });

  it('aborts an in-flight network tool, stops the model after one call, and saves no assistant message or title on client disconnect', async () => {
    const replyModel = new ScriptedModel([
      new AIMessage({
        content: '',
        tool_calls: [
          {
            name: 'wikipedia_summary',
            args: { topic: 'Alan Turing' },
            id: 'wiki-call-1',
            type: 'tool_call',
          },
        ],
      }),
      new AIMessage('Should never be generated after disconnect.'),
    ]);
    const replySpy = vi.spyOn(replyModel, '_generate');

    const titleModel = new ScriptedModel([new AIMessage('Alan Turing Bio')]);
    const titleSpy = vi.spyOn(titleModel, '_generate');

    const app = createApp({
      buildAgent: (_model, disabledTools) => buildAgent(replyModel, disabledTools),
      buildTitleAgent: () => buildTitleAgent(titleModel),
    });
    const token = await register(app, 'tool-abort@example.com');

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;

    const realFetch = globalThis.fetch;
    let toolSignal: AbortSignal | undefined;
    let markToolStarted!: () => void;
    const toolStarted = new Promise<void>((resolve) => {
      markToolStarted = resolve;
    });
    let markToolAborted!: () => void;
    const toolAborted = new Promise<void>((resolve) => {
      markToolAborted = resolve;
    });

    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://en.wikipedia.org/')) {
        toolSignal = init?.signal ?? undefined;
        markToolStarted();
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) {
            markToolAborted();
            reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
            return;
          }
          signal?.addEventListener(
            'abort',
            () => {
              markToolAborted();
              reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
            },
            { once: true },
          );
        });
      }
      return realFetch(input, init);
    }));

    try {
      const body = JSON.stringify({ content: 'Tell me about Alan Turing.' });
      const clientReq = http.request({
        hostname: '127.0.0.1',
        port,
        path: '/api/conversation',
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      });
      clientReq.on('error', () => {
        // Expected when the client destroys the socket mid-stream.
      });
      clientReq.write(body);
      clientReq.end();

      await toolStarted;
      clientReq.destroy();

      await Promise.race([
        toolAborted,
        new Promise((_resolve, reject) =>
          setTimeout(() => reject(new Error('Timed out waiting for tool fetch to abort')), 2000),
        ),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 150));

      const chat = await ChatModel.findOne({});
      const messages = await MessageModel.find({ chatId: chat?._id }).sort({ createdAt: 1 });

      expect(toolSignal?.aborted).toBe(true);
      expect(replySpy).toHaveBeenCalledTimes(1);
      expect(titleSpy).not.toHaveBeenCalled();
      expect(messages.map((message) => message.role)).toEqual(['user']);
      expect(chat?.title).toBe('New chat');
    } finally {
      vi.unstubAllGlobals();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('aborts in-flight title generation on client disconnect and writes no fallback title', async () => {
    let titleSignal: AbortSignal | undefined;
    let markTitleStarted!: () => void;
    const titleStarted = new Promise<void>((resolve) => {
      markTitleStarted = resolve;
    });
    let markTitleAborted!: () => void;
    const titleAborted = new Promise<void>((resolve) => {
      markTitleAborted = resolve;
    });

    const titleModel = new ScriptedModel([new AIMessage('Should Never Save')]);
    vi.spyOn(titleModel, '_generate').mockImplementation(async (_messages, options) => {
      titleSignal = options?.signal;
      markTitleStarted();
      await new Promise<void>((_resolve, reject) => {
        const signal = options?.signal;
        if (signal?.aborted) {
          markTitleAborted();
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
          return;
        }
        signal?.addEventListener(
          'abort',
          () => {
            markTitleAborted();
            reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
          },
          { once: true },
        );
      });
      throw new Error('unreachable');
    });

    const app = createApp({
      buildAgent: (_model, disabledTools) => buildAgent(new ScriptedModel([new AIMessage('Hello back!')]), disabledTools),
      buildTitleAgent: () => buildTitleAgent(titleModel),
    });
    const token = await register(app, 'title-abort@example.com');

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;

    try {
      const body = JSON.stringify({ content: 'Plan a quiet weekend trip to Kyoto.' });
      const clientReq = http.request({
        hostname: '127.0.0.1',
        port,
        path: '/api/conversation',
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      });
      clientReq.on('error', () => {
        // Expected when the client destroys the socket mid-stream.
      });
      clientReq.write(body);
      clientReq.end();

      await titleStarted;
      clientReq.destroy();

      await Promise.race([
        titleAborted,
        new Promise((_resolve, reject) =>
          setTimeout(() => reject(new Error('Timed out waiting for title generation to abort')), 2000),
        ),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 150));

      const chat = await ChatModel.findOne({});
      const messages = await MessageModel.find({ chatId: chat?._id }).sort({ createdAt: 1 });

      expect(titleSignal?.aborted).toBe(true);
      expect(messages.map((message) => message.role)).toEqual(['user', 'assistant']);
      expect(chat?.title).toBe('New chat');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('saves no assistant reply and makes no further model call when disconnecting during a reply to a message with an attachment', async () => {
    const attachmentText = 'Transient attachment notes';
    const replyModel = new ScriptedModel([
      new AIMessage({
        content: '',
        tool_calls: [
          {
            name: 'wikipedia_summary',
            args: { topic: 'Alan Turing' },
            id: 'wiki-attach-1',
            type: 'tool_call',
          },
        ],
      }),
      new AIMessage('Should never be generated after disconnect.'),
    ]);
    const replySpy = vi.spyOn(replyModel, '_generate');

    const titleModel = new ScriptedModel([new AIMessage('Attachment Summary')]);
    const titleSpy = vi.spyOn(titleModel, '_generate');

    const app = createApp({
      buildAgent: (_model, disabledTools, style) => buildAgent(replyModel, disabledTools, style),
      buildTitleAgent: () => buildTitleAgent(titleModel),
    });
    const token = await register(app, 'attachment-abort@example.com');

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;

    const realFetch = globalThis.fetch;
    let toolSignal: AbortSignal | undefined;
    let markToolStarted!: () => void;
    const toolStarted = new Promise<void>((resolve) => {
      markToolStarted = resolve;
    });
    let markToolAborted!: () => void;
    const toolAborted = new Promise<void>((resolve) => {
      markToolAborted = resolve;
    });

    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://en.wikipedia.org/')) {
        toolSignal = init?.signal ?? undefined;
        markToolStarted();
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          if (signal?.aborted) {
            markToolAborted();
            reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
            return;
          }
          signal?.addEventListener(
            'abort',
            () => {
              markToolAborted();
              reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
            },
            { once: true },
          );
        });
      }
      return realFetch(input, init);
    }));

    try {
      const body = JSON.stringify({
        content: 'Summarize this attachment.',
        attachment: { name: 'notes.txt', text: attachmentText },
      });
      const clientReq = http.request({
        hostname: '127.0.0.1',
        port,
        path: '/api/conversation',
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      });
      clientReq.on('error', () => {
        // Expected when the client destroys the socket mid-stream.
      });
      clientReq.write(body);
      clientReq.end();

      await toolStarted;
      clientReq.destroy();

      await Promise.race([
        toolAborted,
        new Promise((_resolve, reject) =>
          setTimeout(() => reject(new Error('Timed out waiting for tool fetch to abort')), 2000),
        ),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 150));

      const chat = await ChatModel.findOne({});
      const messages = await MessageModel.find({ chatId: chat?._id }).sort({ createdAt: 1 });

      expect(toolSignal?.aborted).toBe(true);
      expect(replySpy).toHaveBeenCalledTimes(1);
      expect(
        replySpy.mock.calls[0]?.[0].some(
          (message) =>
            typeof message.content === 'string' &&
            message.content.includes(`<attachment>\n${attachmentText}\n</attachment>`),
        ),
      ).toBe(true);
      expect(titleSpy).not.toHaveBeenCalled();
      expect(messages.map((message) => message.role)).toEqual(['user']);
      expect(messages[0]?.content).toBe('Summarize this attachment.');
      expect(messages[0]?.content).not.toContain(attachmentText);
      expect(chat?.title).toBe('New chat');
    } finally {
      vi.unstubAllGlobals();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('streams, persists, and reloads sources from tool results', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          name: 'react',
          version: '19.0.0',
          description: 'A JavaScript library for building user interfaces',
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    );

    const app = scriptedApp(
      [
        new AIMessage({
          content: '',
          tool_calls: [
            {
              name: 'npm_package_info',
              args: { packageName: 'react' },
              id: 'npm-tool-call',
              type: 'tool_call',
            },
          ],
        }),
        new AIMessage('React is a JavaScript library for building user interfaces.'),
      ],
      [new AIMessage('React Package Information')],
    );

    const token = await register(app, 'sources@example.com');

    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Tell me about the React npm package.' });

    const chatId = conversationIdFrom(response.text);

    const assistant = await MessageModel.findOne({
      chatId,
      role: 'assistant',
    });

    const messages = await request(app)
      .get(`/api/conversation/${chatId}/messages`)
      .set('Authorization', `Bearer ${token}`);

    const expectedSources = [
      {
        title: 'npm Registry',
        url: 'https://registry.npmjs.org/',
      },
    ];

    expect(response.status).toBe(200);
    expect(response.text).toContain('event: done');
    expect(response.text).toContain(
      '"sources":[{"title":"npm Registry","url":"https://registry.npmjs.org/"}]',
    );

    expect(assistant?.toObject().sources).toEqual(expectedSources);

    expect(messages.body.data.messages).toContainEqual(
      expect.objectContaining({
        role: 'assistant',
        sources: expectedSources,
      }),
    );

    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://registry.npmjs.org/react/latest',
      expect.any(Object),
    );
  });

  it('does not stream or persist rejected tool sources', async () => {
    const maliciousSources = [
      {
        title: 'Unknown host',
        url: 'https://evil.example.com/',
      },
      {
        title: 'Private destination',
        url: 'https://127.0.0.1/admin',
      },
      {
        title: 'Secret query',
        url: 'https://registry.npmjs.org/?api_key=secret123',
      },
      {
        title: 'Credentials',
        url: 'https://user:password@registry.npmjs.org/',
      },
    ];

    const toolMessage = new ToolMessage({
      content: 'Package information retrieved.',
      tool_call_id: 'npm-call',
      name: 'npm_package_info',
      artifact: {
        sources: maliciousSources,
      },
    });

    const fakeAgent = {
      stream: async () =>
        (async function* () {
          yield [toolMessage, {}];
          yield [new AIMessage('Here is the package information.'), {}];
        })(),
    };

    const app = createApp({
      buildAgent: () => fakeAgent as unknown as ReturnType<typeof buildAgent>,
      buildTitleAgent: () => buildTitleAgent(new ScriptedModel([])),
    });

    const token = await register(app, 'rejected-sources@example.com');

    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Check this package.' });

    const chatId = conversationIdFrom(response.text);

    const assistant = await MessageModel.findOne({
      chatId,
      role: 'assistant',
    });

    const messages = await request(app)
      .get(`/api/conversation/${chatId}/messages`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.status).toBe(200);
    expect(response.text).toContain('event: done');
    expect(response.text).toContain('"sources":[]');

    for (const source of maliciousSources) {
      expect(response.text).not.toContain(source.url);
    }

    expect(assistant?.toObject().sources).toEqual([]);

    expect(messages.body.data.messages).toContainEqual(
      expect.objectContaining({
        role: 'assistant',
        sources: [],
      }),
    );

    for (const source of maliciousSources) {
      expect(JSON.stringify(assistant?.toObject().sources)).not.toContain(source.url);
      expect(JSON.stringify(messages.body.data.messages)).not.toContain(source.url);
    }
  });

  it('streams a reply with the attachment included in the model history', async () => {
    const generateSpy = vi.spyOn(ScriptedModel.prototype, '_generate');
    const app = scriptedApp([new AIMessage('I read the attached text.')]);
    const token = await register(app, 'attachment-history@example.com');
    const text = 'Notes for the assistant';
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({
        content: 'Summarize this file.',
        attachment: { name: 'notes.TXT', text },
        disabledTools: ['calculator'],
      });
    const chatId = conversationIdFrom(response.text);

    expect(response.status).toBe(200);
    expect((await ChatModel.findById(chatId))?.disabledTools).toEqual(['calculator']);
    expect(response.text).toContain('event: token');
    expect(response.text).toContain('event: done');
    expect(
      generateSpy.mock.calls.some(([messages]) =>
        messages.some(
          (message) =>
            typeof message.content === 'string' &&
            message.content.includes(`<attachment>\n${text}\n</attachment>`),
        ),
      ),
    ).toBe(true);
  });

  it('stores only the original message content when a text file is attached', async () => {
    const app = scriptedApp([new AIMessage('Done.')]);
    const token = await register(app, 'attachment-storage@example.com');
    const text = 'Private file contents';
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Review this file.', attachment: { name: 'private.txt', text } });
    const chatId = conversationIdFrom(response.text);
    const userMessage = await MessageModel.findOne({ chatId, role: 'user' });

    expect(response.status).toBe(200);
    expect(userMessage?.content).toBe('Review this file.');
    expect(userMessage?.content).not.toContain(text);
  });

  it('rejects attachments whose filenames are not plain text files', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'attachment-type@example.com');
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Review this file.', attachment: { name: 'photo.png', text: 'not an image' } });

    expect(response.status).toBe(400);
    expect(response.body.error.details).toContainEqual({
      field: 'attachment',
      message: 'Only plain text (.txt) files are supported',
    });
  });

  it.each([
    ['missing name', { text: 'file contents' }],
    ['missing text', { name: 'notes.txt' }],
    ['empty object', {}],
    ['null', null],
    ['extra keys', { name: 'notes.txt', text: 'file contents', metadata: 'unexpected' }],
  ])('rejects an invalid attachment object (%s)', async (_description, attachment) => {
    const app = scriptedApp([]);
    const token = await register(
      app,
      `attachment-shape-${String(_description).replace(/\s/g, '-')}-@example.com`,
    );
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Review this file.', attachment });

    expect(response.status).toBe(400);
  });

  it.each([
    ['Hindi', 'न'.repeat(21_845)],
    ['emoji', '😀'.repeat(16_384)],
    ['escaped characters', '\n'.repeat(32_768)],
  ])('rejects %s attachment text above the JSON-encoded byte limit', async (_description, text) => {
    const app = scriptedApp([]);
    const token = await register(
      app,
      `attachment-bytes-${String(_description).replace(/\s/g, '-')}-@example.com`,
    );
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Review this file.', attachment: { name: 'large.txt', text } });

    expect(response.status).toBe(400);
    expect(response.body.error.details).toContainEqual({
      field: 'attachment',
      message: 'Attachment text must be no larger than 64 KB when JSON-encoded',
    });
  });

  it('rejects attachment text containing a NUL character', async () => {
    const app = scriptedApp([]);
    const token = await register(app, 'attachment-nul@example.com');
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Review this file.', attachment: { name: 'nul.txt', text: 'before\u0000after' } });

    expect(response.status).toBe(400);
    expect(response.body.error.details).toContainEqual({
      field: 'attachment',
      message: 'Attachment text must not contain a NUL character',
    });
  });

  it('keeps citations and saves the answer when a result has no snippet', async () => {
    vi.stubEnv('TAVILY_API_KEY', 'test-key');
    try {
      const results = [{ title: 'Report', url: 'https://example.com/report.pdf', content: '' }];
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ results })));
      const app = scriptedApp([new AIMessage('Report [1](https://example.com/report.pdf).')], [new AIMessage('Report')]);
      const token = await register(app, 'empty-snippet@example.com');
      const response = await request(app)
        .post('/api/conversation')
        .set('Authorization', `Bearer ${token}`)
        .send({ content: 'Find the report', webSearch: true });
      expect(response.text).toContain('event: done');
      const answer = await MessageModel.findOne({ role: 'assistant' });
      expect(answer?.sources?.[0]?.url).toBe(results[0].url);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('searches once for an opted-in message, persists sources, and validates citations', async () => {
    vi.stubEnv('TAVILY_API_KEY', 'test-key');
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            { title: 'Release notes', url: 'https://example.com/release', content: 'Version 2 is out.' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    const app = scriptedApp(
      [new AIMessage('Version 2 is out [1](https://example.com/release). Fake [2](https://evil.example/x).')],
      [new AIMessage('Release')],
    );
    const token = await register(app, 'web-search@example.com');
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'What is the latest release?', webSearch: true });
    const chatId = conversationIdFrom(response.text);
    const messages = await MessageModel.find({ chatId }).sort({ createdAt: 1 });

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(response.text).toContain('event: sources');
    expect(response.text).toContain('https://example.com/release');
    expect(response.text).not.toContain('https://evil.example/x');
    expect(messages[1].content).toContain('[1](https://example.com/release)');
    expect(messages[1].content).not.toContain('evil.example');
    expect(messages[1].sources).toEqual([
      expect.objectContaining({ title: 'Release notes', url: 'https://example.com/release', snippet: 'Version 2 is out.' }),
    ]);

    const listed = await request(app)
      .get(`/api/conversation/${chatId}/messages`)
      .set('Authorization', `Bearer ${token}`);
    expect(listed.body.data.messages[1].sources[0].url).toBe('https://example.com/release');
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('does not search when web search is off and rejects a non-boolean mode', async () => {
    vi.stubEnv('TAVILY_API_KEY', 'test-key');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const app = scriptedApp([new AIMessage('Normal answer.')], [new AIMessage('Normal')]);
    const token = await register(app, 'web-search-off@example.com');

    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hello', webSearch: false });
    expect(response.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();

    const invalid = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hello', webSearch: 'yes' });
    expect(invalid.status).toBe(400);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('keeps chat working with a clear notice when the search key is missing', async () => {
    vi.stubEnv('TAVILY_API_KEY', '');
    const app = scriptedApp([new AIMessage('Normal answer.')], [new AIMessage('Normal')]);
    const token = await register(app, 'web-search-missing-key@example.com');
    const response = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Check the web', webSearch: true });
    const chatId = conversationIdFrom(response.text);
    const messages = await MessageModel.find({ chatId }).sort({ createdAt: 1 });

    expect(response.status).toBe(200);
    expect(response.text).toContain('Web search is not configured');
    expect(messages[1].content).toContain('Web search is not configured');
    expect(messages[1].content).toContain('Normal answer.');
    expect(messages[1].sources ?? []).toEqual([]);
    vi.unstubAllEnvs();
  });

  it('searches again when an answer whose web search failed is regenerated', async () => {
    vi.stubEnv('TAVILY_API_KEY', 'test-key');
    const results = [{ title: 'Release notes', url: 'https://example.com/release', content: 'Version 2 is out.' }];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('slow down', { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ results }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const app = scriptedApp(
      [new AIMessage('Normal answer.'), new AIMessage('Version 2 is out [1](https://example.com/release).')],
      [new AIMessage('Release')],
    );
    const token = await register(app, 'web-search-regenerate@example.com');
    const sent = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'What is the latest release?', webSearch: true });
    const chatId = conversationIdFrom(sent.text);
    await request(app)
      .post(`/api/conversation/${chatId}/regenerate`)
      .set('Authorization', `Bearer ${token}`);
    const answer = await MessageModel.findOne({ chatId, role: 'assistant' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(answer?.content).toBe('Version 2 is out [1](https://example.com/release).');
    expect(answer?.sources).toHaveLength(1);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('aborts the web search on disconnect during send and regenerate, starts no model call, and releases the guard', async () => {
    vi.stubEnv('TAVILY_API_KEY', 'test-key');
    const replyModel = new ScriptedModel([
      new AIMessage('Version 2 is out [1](https://example.com/release).'),
      new AIMessage('Version 2 is still out [1](https://example.com/release).'),
    ]);
    const replySpy = vi.spyOn(replyModel, '_generate');
    const app = createApp({
      buildAgent: (_model, disabledTools) => buildAgent(replyModel, disabledTools),
      buildTitleAgent: () => buildTitleAgent(new ScriptedModel([new AIMessage('Release')])),
    });
    const token = await register(app, 'web-search-abort@example.com');
    const authorization = { Authorization: `Bearer ${token}` };

    let mode: 'hang' | 'ok' = 'hang';
    let searchSignal: AbortSignal | undefined;
    let markStarted!: () => void;
    let markAborted!: () => void;
    let started = new Promise<void>((resolve) => { markStarted = resolve; });
    let aborted = new Promise<void>((resolve) => { markAborted = resolve; });
    const resetSearchWait = () => {
      started = new Promise<void>((resolve) => { markStarted = resolve; });
      aborted = new Promise<void>((resolve) => { markAborted = resolve; });
    };
    const results = [{ title: 'Release notes', url: 'https://example.com/release', content: 'Version 2 is out.' }];
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      if (mode === 'ok') {
        return Promise.resolve(new Response(JSON.stringify({ results }), { status: 200 }));
      }
      searchSignal = init?.signal ?? undefined;
      markStarted();
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal?.aborted) {
          markAborted();
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
          return;
        }
        signal?.addEventListener('abort', () => {
          markAborted();
          reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
        }, { once: true });
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const { port } = server.address() as AddressInfo;
    const rawPost = (path: string, body?: object) => {
      const text = body ? JSON.stringify(body) : '';
      const clientReq = http.request({
        hostname: '127.0.0.1',
        port,
        path,
        method: 'POST',
        headers: {
          ...authorization,
          ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) } : {}),
        },
      });
      clientReq.on('error', () => {
        // Expected when the client destroys the socket during the search.
      });
      if (text) clientReq.write(text);
      clientReq.end();
      return clientReq;
    };
    const waitForAbort = async () => {
      await Promise.race([
        aborted,
        new Promise((_resolve, reject) =>
          setTimeout(() => reject(new Error('Timed out waiting for web search to abort')), 2000)),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 150));
    };

    try {
      // Stop during the search on send: the page already has the conversation
      // event, so it stays on this chat. No model call, no assistant message.
      const sendReq = rawPost('/api/conversation', { content: 'What is the latest release?', webSearch: true });
      let received = '';
      sendReq.on('response', (response) => response.on('data', (chunk) => { received += String(chunk); }));
      await started;
      await vi.waitFor(() => expect(received).toContain('event: conversation'));
      sendReq.destroy();
      await waitForAbort();
      expect(searchSignal?.aborted).toBe(true);
      expect(replySpy).not.toHaveBeenCalled();
      const chat = await ChatModel.findOne({});
      const chatId = chat!._id.toString();
      expect((await MessageModel.find({ chatId })).map((message) => message.role)).toEqual(['user']);

      // The guard is released, so the same chat can send again.
      mode = 'ok';
      const sent = await request(app).post('/api/conversation').set(authorization)
        .send({ content: 'What is the latest release?', conversationId: chatId, webSearch: true });
      expect(sent.text).toContain('event: done');
      expect(replySpy).toHaveBeenCalledTimes(1);

      // Stop during the search on regenerate: no new model call, answer unchanged.
      mode = 'hang';
      resetSearchWait();
      const regenerateReq = rawPost(`/api/conversation/${chatId}/regenerate`);
      await started;
      regenerateReq.destroy();
      await waitForAbort();
      expect(searchSignal?.aborted).toBe(true);
      expect(replySpy).toHaveBeenCalledTimes(1);
      const answer = await MessageModel.findOne({ chatId, role: 'assistant' });
      expect(answer?.content).toBe('Version 2 is out [1](https://example.com/release).');

      // The guard is released again, so regenerate can run to completion.
      mode = 'ok';
      const regenerated = await request(app).post(`/api/conversation/${chatId}/regenerate`).set(authorization);
      expect(regenerated.text).toContain('event: done');
      expect(replySpy).toHaveBeenCalledTimes(2);
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  async function chatWithMessage(app: ReturnType<typeof createApp>, email: string) {
    const token = await register(app, email);
    const owner = await UserModel.findOne({ email });
    const chat = await ChatModel.create({ userId: owner!._id });
    await MessageModel.create({ chatId: chat._id, userId: owner!._id, role: 'user', content: 'Hi' });
    return { token, chatId: chat._id.toString() };
  }

  const remove = (app: ReturnType<typeof createApp>, chatId: string, token: string) =>
    request(app).delete(`/api/conversation/${chatId}`).set('Authorization', `Bearer ${token}`);

  it('deletes only the owner’s conversation and its messages', async () => {
    const app = scriptedApp([]);
    const { token, chatId } = await chatWithMessage(app, 'delete-owner@example.com');
    const otherToken = await register(app, 'delete-other@example.com');

    expect((await remove(app, chatId, otherToken)).status).toBe(404);
    expect(await MessageModel.countDocuments({ chatId })).toBe(1);

    expect((await remove(app, chatId, token)).status).toBe(200);
    expect(await ChatModel.findById(chatId)).toBeNull();
    expect(await MessageModel.countDocuments({ chatId })).toBe(0);
  });

  it('cleans up left-over messages when a failed delete is retried', async () => {
    const app = scriptedApp([]);
    const { token, chatId } = await chatWithMessage(app, 'delete-retry@example.com');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(messageDAO, 'deleteByChatForUser').mockRejectedValueOnce(new Error('database down'));

    expect((await remove(app, chatId, token)).status).toBe(500);
    expect(await MessageModel.countDocuments({ chatId })).toBe(1);

    expect((await remove(app, chatId, token)).status).toBe(404);
    expect(await MessageModel.countDocuments({ chatId })).toBe(0);
  });

  it('leaves no message and sends no done event when the chat is deleted before the reply is saved', async () => {
    const app = scriptedApp([new AIMessage('Hello')]);
    const { token, chatId } = await chatWithMessage(app, 'delete-race@example.com');
    const create = messageDAO.create.bind(messageDAO);
    vi.spyOn(messageDAO, 'create').mockImplementation(async (input) => {
      // Delete in the gap just before the assistant reply is inserted.
      if (input.role === 'assistant') await remove(app, chatId, token);
      return create(input);
    });

    const sent = await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hello', conversationId: chatId });

    expect(sent.text).toContain('This chat was deleted.');
    expect(sent.text).not.toContain('event: done');
    expect(await MessageModel.countDocuments({ chatId })).toBe(0);
  });

  it('removes the user message when the chat is deleted before it is saved and the reply fails', async () => {
    const app = scriptedApp([]);
    const { token, chatId } = await chatWithMessage(app, 'delete-failed-reply@example.com');
    const create = messageDAO.create.bind(messageDAO);
    vi.spyOn(messageDAO, 'create').mockImplementation(async (input) => {
      await remove(app, chatId, token);
      return create(input);
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await request(app)
      .post('/api/conversation')
      .set('Authorization', `Bearer ${token}`)
      .send({ content: 'Hello', conversationId: chatId });

    await vi.waitFor(async () => expect(await MessageModel.countDocuments({ chatId })).toBe(0));
  });
});
