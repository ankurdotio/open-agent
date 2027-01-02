import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from './app.js';
import { PromptModel } from './models/prompt.model.js';
import { UserModel } from './models/user.model.js';

let mongo: MongoMemoryServer;
const app = createApp();

async function register(email: string) {
  const response = await request(app).post('/api/auth/register').send({
    name: 'Student',
    email,
    password: 'password123',
  });
  expect(response.status).toBe(201);
  return response.body.data.accessToken as string;
}

function auth(token: string) {
  return { Authorization: `Bearer ${token}` };
}

async function createPrompt(token: string, name: string, text = 'Review this code') {
  return request(app).post('/api/prompts').set(auth(token)).send({ name, text });
}

describe('saved prompt API', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    await mongoose.connect(mongo.getUri());
    await PromptModel.init();
  });

  afterEach(async () => {
    await Promise.all([PromptModel.deleteMany({}), UserModel.deleteMany({})]);
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await mongo?.stop();
  });

  it('requires sign-in for every route', async () => {
    const id = new mongoose.Types.ObjectId().toString();
    await request(app).get('/api/prompts').expect(401);
    await request(app).post('/api/prompts').send({ name: 'review', text: 'Hi' }).expect(401);
    await request(app).patch(`/api/prompts/${id}`).send({ name: 'review', text: 'Hi' }).expect(401);
    await request(app).delete(`/api/prompts/${id}`).expect(401);
  });

  it('creates, lists, updates and deletes a prompt', async () => {
    const token = await register('crud@example.com');

    const created = await createPrompt(token, 'review', 'Review {{code}}');
    expect(created.status).toBe(201);
    expect(created.body.data.prompt).toMatchObject({ name: 'review', text: 'Review {{code}}' });
    expect(created.body.data.prompt.userId).toBeUndefined();
    expect(created.body.data.prompt.slot).toBeUndefined();
    const id = created.body.data.prompt.id as string;

    await createPrompt(token, 'explain', 'Explain simply');
    const list = await request(app).get('/api/prompts').set(auth(token)).expect(200);
    expect(list.body.data.prompts.map((prompt: { name: string }) => prompt.name)).toEqual([
      'explain',
      'review',
    ]);

    const updated = await request(app)
      .patch(`/api/prompts/${id}`)
      .set(auth(token))
      .send({ name: 'review-code', text: 'Review carefully' })
      .expect(200);
    expect(updated.body.data.prompt).toMatchObject({ id, name: 'review-code' });

    await request(app).delete(`/api/prompts/${id}`).set(auth(token)).expect(200);
    const after = await request(app).get('/api/prompts').set(auth(token)).expect(200);
    expect(after.body.data.prompts).toHaveLength(1);
  });

  it('validates name and text', async () => {
    const token = await register('validate@example.com');
    for (const name of ['', 'Review', 'has space', 'under_score', 'a'.repeat(31), 42]) {
      await request(app).post('/api/prompts').set(auth(token)).send({ name, text: 'Hi' }).expect(400);
    }
    for (const text of ['', '   ', 'a'.repeat(2001), 42]) {
      await request(app).post('/api/prompts').set(auth(token)).send({ name: 'ok', text }).expect(400);
    }
    await createPrompt(token, 'a'.repeat(30), 'a'.repeat(2000)).then((res) => expect(res.status).toBe(201));
    await request(app)
      .patch('/api/prompts/not-an-id')
      .set(auth(token))
      .send({ name: 'ok', text: 'Hi' })
      .expect(400);
  });

  it('returns 409 for a repeated name, even when requests arrive together', async () => {
    const token = await register('duplicate@example.com');
    const [first, second] = await Promise.all([createPrompt(token, 'review'), createPrompt(token, 'review')]);
    expect([first.status, second.status].sort()).toEqual([201, 409]);
    await createPrompt(token, 'review').then((res) => expect(res.status).toBe(409));
    expect(await PromptModel.countDocuments({ name: 'review' })).toBe(1);
  });

  it('returns 409 when renaming onto an existing name but allows keeping the same name', async () => {
    const token = await register('rename@example.com');
    const first = await createPrompt(token, 'one');
    await createPrompt(token, 'two');
    const id = first.body.data.prompt.id as string;

    await request(app)
      .patch(`/api/prompts/${id}`)
      .set(auth(token))
      .send({ name: 'two', text: 'Changed' })
      .expect(409);
    await request(app)
      .patch(`/api/prompts/${id}`)
      .set(auth(token))
      .send({ name: 'one', text: 'Changed' })
      .expect(200);
  });

  it('keeps prompts isolated per user with 404 for another user', async () => {
    const owner = await register('owner@example.com');
    const other = await register('other@example.com');
    const created = await createPrompt(owner, 'review');
    const id = created.body.data.prompt.id as string;

    const otherList = await request(app).get('/api/prompts').set(auth(other)).expect(200);
    expect(otherList.body.data.prompts).toEqual([]);
    await request(app)
      .patch(`/api/prompts/${id}`)
      .set(auth(other))
      .send({ name: 'stolen', text: 'Hi' })
      .expect(404);
    await request(app).delete(`/api/prompts/${id}`).set(auth(other)).expect(404);

    // The same name is fine for a different user.
    await createPrompt(other, 'review').then((res) => expect(res.status).toBe(201));
    const ownerList = await request(app).get('/api/prompts').set(auth(owner)).expect(200);
    expect(ownerList.body.data.prompts).toHaveLength(1);
    expect(ownerList.body.data.prompts[0].name).toBe('review');
  });

  it('enforces the limit of 50 prompts per user', async () => {
    const token = await register('limit@example.com');
    const user = await UserModel.findOne({ email: 'limit@example.com' });
    await PromptModel.insertMany(
      Array.from({ length: 50 }, (_, index) => ({
        userId: user!._id,
        name: `prompt-${index}`,
        text: 'Hi',
        slot: index,
      })),
    );

    const blocked = await createPrompt(token, 'one-more');
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('PROMPT_LIMIT_REACHED');

    const list = await request(app).get('/api/prompts').set(auth(token)).expect(200);
    await request(app).delete(`/api/prompts/${list.body.data.prompts[0].id}`).set(auth(token)).expect(200);
    await createPrompt(token, 'one-more').then((res) => expect(res.status).toBe(201));
  });

  it('never exceeds 50 prompts when creates race for the last seat', async () => {
    const token = await register('race@example.com');
    const user = await UserModel.findOne({ email: 'race@example.com' });
    await PromptModel.insertMany(
      Array.from({ length: 49 }, (_, index) => ({
        userId: user!._id,
        name: `prompt-${index}`,
        text: 'Hi',
        slot: index,
      })),
    );

    const results = await Promise.all([
      createPrompt(token, 'racer-one'),
      createPrompt(token, 'racer-two'),
      createPrompt(token, 'racer-three'),
    ]);

    expect(results.map((res) => res.status).sort()).toEqual([201, 409, 409]);
    for (const blocked of results.filter((res) => res.status === 409)) {
      expect(blocked.body.error.code).toBe('PROMPT_LIMIT_REACHED');
    }
    expect(await PromptModel.countDocuments({ userId: user!._id })).toBe(50);
  });
});
