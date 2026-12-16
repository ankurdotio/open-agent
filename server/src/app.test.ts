import mongoose from 'mongoose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';

describe('HTTP foundation', () => {
  it('returns the health success envelope when MongoDB is connected', async () => {
    const mongoConnection = { readyState: mongoose.ConnectionStates.connected };
    const response = await request(createApp({ mongoConnection })).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      message: 'Service is healthy',
      data: { status: 'ok' },
    });
  });

  it('returns a safe 503 error when MongoDB is disconnected', async () => {
    const mongoConnection = { readyState: mongoose.ConnectionStates.disconnected };
    const response = await request(createApp({ mongoConnection })).get('/api/health');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      success: false,
      message: 'Service temporarily unavailable',
      error: { code: 'DATABASE_UNAVAILABLE', details: [] },
    });
  });

  it('checks the current MongoDB connection state on every health request', async () => {
    const mongoConnection = { readyState: mongoose.ConnectionStates.connecting };
    const app = createApp({ mongoConnection });

    await request(app).get('/api/health').expect(503);
    mongoConnection.readyState = mongoose.ConnectionStates.connected;
    await request(app).get('/api/health').expect(200);
    mongoConnection.readyState = mongoose.ConnectionStates.disconnecting;
    await request(app).get('/api/health').expect(503);
  });

  it('returns the not-found error envelope', async () => {
    const response = await request(createApp()).get('/missing');

    expect(response.status).toBe(404);
    expect(response.body.success).toBe(false);
    expect(response.body.error.code).toBe('NOT_FOUND');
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
