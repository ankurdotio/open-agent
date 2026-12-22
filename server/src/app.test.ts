import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from './app.js';
import type { RateLimitStore } from './middleware/apiRateLimit.middleware.js';

describe('HTTP foundation', () => {
  afterEach(vi.restoreAllMocks);

  it('returns 200 when MongoDB is connected', async () => {
    vi.spyOn(mongoose.connection, 'readyState', 'get').mockReturnValue(mongoose.STATES.connected);

    await request(createApp()).get('/api/health').expect(200, {
      success: true,
      message: 'Service is healthy',
      data: { status: 'ok' },
    });
  });

  it('returns 503 when MongoDB is disconnected', async () => {
    vi.spyOn(mongoose.connection, 'readyState', 'get').mockReturnValue(mongoose.STATES.disconnected);

    await request(createApp()).get('/api/health').expect(503, {
      success: false,
      message: 'Service is temporarily unavailable',
      error: { code: 'DATABASE_UNAVAILABLE', details: [] },
    });
  });

  it('returns the not-found error envelope', async () => {
    const response = await request(createApp()).get('/missing');

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe('NOT_FOUND');
  });

  it('rate limits API routes but not the health check', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(mongoose.connection, 'readyState', 'get').mockReturnValue(mongoose.STATES.connected);
    const keys: string[] = [];
    const rateLimitStore: RateLimitStore = {
      increment: async (key) => {
        keys.push(key);
        return { count: 101, resetMs: 30_000 };
      },
    };
    const app = createApp({ rateLimitStore });

    await request(app).get('/api/health').expect(200);
    const response = await request(app).get('/api/tools');

    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('30');
    expect(response.body.error.code).toBe('TOO_MANY_REQUESTS');
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^api:/);
  });

  it('rejects malformed JSON with the validation envelope', async () => {
    const response = await request(createApp())
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });
});
