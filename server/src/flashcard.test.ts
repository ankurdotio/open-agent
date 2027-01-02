import { randomUUID } from 'node:crypto';
import { AIMessage } from '@langchain/core/messages';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildFlashcardAgent } from './agent/flashcardAgent.js';
import { createApp } from './app.js';
import { FlashcardModel, FlashcardQuotaModel } from './models/flashcard.model.js';
import { UserModel } from './models/user.model.js';
import { ScriptedModel } from './test/scriptedModel.js';

let mongo: MongoMemoryReplSet;

const draftOutput = JSON.stringify({
  cards: [
    { front: 'What is spaced repetition?', back: 'A learning technique that reviews material over time.' },
    { front: 'What does SM-2 calculate?', back: 'The next review interval and ease factor.' },
    { front: 'Who sets a card due date?', back: 'The server-side review scheduler.' },
  ],
});

async function register(app: ReturnType<typeof createApp>): Promise<string> {
  const response = await request(app).post('/api/auth/register').send({
    name: 'Student',
    email: `student-${randomUUID()}@example.com`,
    password: 'valid-pass-123',
  });
  expect(response.status).toBe(201);
  return response.body.data.accessToken as string;
}

describe('flashcard API', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryReplSet.create({
      instanceOpts: [{ launchTimeout: 30_000 }],
      replSet: { count: 1 },
    });
    await mongoose.connect(mongo.getUri());
  }, 60_000);

  beforeEach(async () => {
    await Promise.all([
      FlashcardModel.deleteMany({}),
      FlashcardQuotaModel.deleteMany({}),
      UserModel.deleteMany({}),
    ]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await mongoose.disconnect();
    if (mongo) await mongo.stop();
  });

  it('requires authentication for flashcard operations', async () => {
    const app = createApp();

    await request(app).get('/api/flashcards').expect(401);
    await request(app).post('/api/flashcards/generate').send({ answer: 'Text' }).expect(401);
  });

  it('generates drafts without persisting them', async () => {
    const model = new ScriptedModel([new AIMessage(draftOutput)]);
    const app = createApp({ buildFlashcardAgent: () => buildFlashcardAgent(model) });
    const token = await register(app);

    const generated = await request(app)
      .post('/api/flashcards/generate')
      .set('Authorization', `Bearer ${token}`)
      .send({ answer: 'Spaced repetition reviews knowledge over time.' })
      .expect(200);
    const listed = await request(app)
      .get('/api/flashcards')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(generated.body.data.cards).toHaveLength(3);
    expect(listed.body.data.cards).toEqual([]);
    expect(await FlashcardQuotaModel.countDocuments({}).exec()).toBe(0);
  });

  it('returns a clear server error after the second invalid model response', async () => {
    const model = new ScriptedModel([new AIMessage('invalid'), new AIMessage('still invalid')]);
    const app = createApp({ buildFlashcardAgent: () => buildFlashcardAgent(model) });
    const token = await register(app);

    const response = await request(app)
      .post('/api/flashcards/generate')
      .set('Authorization', `Bearer ${token}`)
      .send({ answer: 'A short answer.' })
      .expect(502);

    expect(response.body.error.code).toBe('FLASHCARD_GENERATION_FAILED');
    expect(response.body.message).toContain('invalid output after one retry');
    expect(model.calls).toHaveLength(2);
    expect(await FlashcardModel.countDocuments({}).exec()).toBe(0);
  });

  it('validates saved card content and rejects client-supplied review dates', async () => {
    const app = createApp();
    const token = await register(app);
    const headers = { Authorization: `Bearer ${token}` };

    await request(app)
      .post('/api/flashcards')
      .set(headers)
      .send({ cards: [{ front: 'x'.repeat(301), back: 'Answer' }] })
      .expect(400);
    await request(app)
      .post('/api/flashcards')
      .set(headers)
      .send({ userId: 'attacker-controlled', cards: [{ front: 'Question', back: 'Answer' }] })
      .expect(400);
    await request(app)
      .post('/api/flashcards')
      .set(headers)
      .send({ cards: [{ front: 'Question', back: 'x'.repeat(1_001) }] })
      .expect(400);

    const created = await request(app)
      .post('/api/flashcards')
      .set(headers)
      .send({ cards: [{ front: 'Question', back: 'Answer' }] })
      .expect(201);
    const cardId = created.body.data.cards[0].id as string;

    await request(app)
      .post(`/api/flashcards/${cardId}/review`)
      .set(headers)
      .send({ rating: 'good', version: 0, dueAt: '2000-01-01T00:00:00.000Z' })
      .expect(400);
    await request(app)
      .post(`/api/flashcards/${cardId}/review`)
      .set(headers)
      .send({ rating: 'unknown', version: 0 })
      .expect(400);
    await request(app)
      .post(`/api/flashcards/${cardId}/review`)
      .set(headers)
      .send({ rating: 'good', version: '0' })
      .expect(400);
    await request(app)
      .get('/api/flashcards/due?limit=0')
      .set(headers)
      .expect(400);
  });

  it('edits and deletes an owned card', async () => {
    const app = createApp();
    const token = await register(app);
    const headers = { Authorization: `Bearer ${token}` };
    const created = await request(app)
      .post('/api/flashcards')
      .set(headers)
      .send({ cards: [{ front: 'Question', back: 'Answer' }] })
      .expect(201);
    const cardId = created.body.data.cards[0].id as string;

    const edited = await request(app)
      .patch(`/api/flashcards/${cardId}`)
      .set(headers)
      .send({ front: 'Updated question', back: 'Updated answer' })
      .expect(200);
    expect(edited.body.data.card).toMatchObject({
      front: 'Updated question',
      back: 'Updated answer',
      version: 1,
    });

    await request(app).delete(`/api/flashcards/${cardId}`).set(headers).expect(200);
    await request(app).get(`/api/flashcards/${cardId}`).set(headers).expect(404);
  });

  it("hides another user's card from reads, edits, deletes, and reviews", async () => {
    const app = createApp();
    const owner = await register(app);
    const other = await register(app);
    const created = await request(app)
      .post('/api/flashcards')
      .set('Authorization', `Bearer ${owner}`)
      .send({ cards: [{ front: 'Question', back: 'Answer' }] })
      .expect(201);
    const cardId = created.body.data.cards[0].id as string;
    const headers = { Authorization: `Bearer ${other}` };

    await request(app).get(`/api/flashcards/${cardId}`).set(headers).expect(404);
    await request(app).patch(`/api/flashcards/${cardId}`).set(headers).send({ front: 'Changed' }).expect(404);
    await request(app).delete(`/api/flashcards/${cardId}`).set(headers).expect(404);
    await request(app)
      .post(`/api/flashcards/${cardId}/review`)
      .set(headers)
      .send({ rating: 'good', version: 0 })
      .expect(404);
    const list = await request(app).get('/api/flashcards').set(headers).expect(200);
    expect(list.body.data.cards).toEqual([]);
  });

  it('records one review and returns a conflict for a stale duplicate', async () => {
    const app = createApp();
    const token = await register(app);
    const headers = { Authorization: `Bearer ${token}` };
    const created = await request(app)
      .post('/api/flashcards')
      .set(headers)
      .send({ cards: [{ front: 'Question', back: 'Answer' }] })
      .expect(201);
    const cardId = created.body.data.cards[0].id as string;

    const reviewed = await request(app)
      .post(`/api/flashcards/${cardId}/review`)
      .set(headers)
      .send({ rating: 'good', version: 0 })
      .expect(200);
    await request(app)
      .post(`/api/flashcards/${cardId}/review`)
      .set(headers)
      .send({ rating: 'easy', version: 0 })
      .expect(409);

    const fetched = await request(app).get(`/api/flashcards/${cardId}`).set(headers).expect(200);
    expect(reviewed.body.data.card.version).toBe(1);
    expect(fetched.body.data.card.reviewCount).toBe(1);
    expect(fetched.body.data.card.version).toBe(1);
  });
});
