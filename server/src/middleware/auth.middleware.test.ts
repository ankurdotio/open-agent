import express from 'express';
import type { Request } from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userDAO } from '../DAO/user.dao.js';
import { errorMiddleware } from './error.middleware.js';
import {
  assertWriteReservation,
  getWriteReservationSignal,
  requireAuth,
  withWriteReservation,
} from './auth.middleware.js';
import { createAccessToken } from '../utils/tokens.js';

const USER_ID = '64b7f0c2a1b2c3d4e5f60718';
const bearer = `Bearer ${createAccessToken(USER_ID)}`;

function buildApp(
  waitForHandler?: Promise<void>,
  onHandlerStart?: (req: Request) => void,
  waitForReservationLoss = false,
) {
  const app = express();

  app.post(
    '/write',
    requireAuth,
    withWriteReservation(async (req, res) => {
      onHandlerStart?.(req);

      if (waitForHandler) {
        await waitForHandler;
      }

      if (waitForReservationLoss) {
        const signal = getWriteReservationSignal(req);
        await new Promise<void>((resolve) => {
          if (signal.aborted) {
            resolve();
          } else {
            signal.addEventListener('abort', () => resolve(), { once: true });
          }
        });
      }

      assertWriteReservation(req);
      res.status(200).json({ ok: true });
    }),
  );

  app.use(errorMiddleware);
  return app;
}

async function expectRenewalFailure(renewal: () => Promise<boolean>) {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });

  vi.mocked(userDAO.renewWrite).mockImplementation(renewal);

  let finishHandler!: () => void;
  let handlerStarted!: () => void;

  const started = new Promise<void>((resolve) => {
    handlerStarted = resolve;
  });

  const handlerGate = new Promise<void>((resolve) => {
    finishHandler = resolve;
  });

  const app = buildApp(handlerGate, () => handlerStarted());

  const responsePromise = request(app)
    .post('/write')
    .set('Authorization', bearer)
    .then((response) => response);

  await started;
  await vi.advanceTimersByTimeAsync(30_000);

  finishHandler();

  const response = await responsePromise;

  expect(response.status).toBe(409);
  expect(response.body.error.code).toBe('WRITE_RESERVATION_LOST');
}

describe('write reservation middleware', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(userDAO, 'beginWrite').mockResolvedValue('test-reservation-id');
    vi.spyOn(userDAO, 'renewWrite').mockResolvedValue(true);
    vi.spyOn(userDAO, 'endWrite').mockResolvedValue();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('allows a write with a valid reservation', async () => {
    const response = await request(buildApp()).post('/write').set('Authorization', bearer);

    expect(response.status).toBe(200);
    expect(userDAO.beginWrite).toHaveBeenCalledWith(USER_ID);
    expect(userDAO.endWrite).toHaveBeenCalledWith(USER_ID, 'test-reservation-id');
  });

  it('rejects a write when a reservation cannot be created', async () => {
    vi.mocked(userDAO.beginWrite).mockResolvedValue(null);

    const response = await request(buildApp()).post('/write').set('Authorization', bearer);

    expect(response.status).toBe(401);
    expect(userDAO.endWrite).not.toHaveBeenCalled();
  });

  it('releases a reservation when earlier middleware ends the response', async () => {
    const app = express();
    app.post(
      '/write',
      requireAuth,
      (_req, res) => {
        res.status(400).json({ ok: false });
      },
      withWriteReservation(async (_req, res) => {
        res.status(200).json({ ok: true });
      }),
    );
    app.use(errorMiddleware);

    const response = await request(app).post('/write').set('Authorization', bearer);

    expect(response.status).toBe(400);
    expect(userDAO.endWrite).toHaveBeenCalledWith(USER_ID, 'test-reservation-id');
  });

  it('releases a reservation when a route validation middleware rejects the request', async () => {
    const app = express();

    app.post(
      '/write',
      requireAuth,
      (_req, _res, next) => {
        next(new Error('Validation failed'));
      },
      withWriteReservation(async (_req, res) => {
        res.status(200).json({ ok: true });
      }),
    );

    app.use(errorMiddleware);

    const response = await request(app).post('/write').set('Authorization', bearer);

    expect(response.status).toBe(500);
    expect(userDAO.beginWrite).toHaveBeenCalledWith(USER_ID);
    expect(userDAO.endWrite).toHaveBeenCalledWith(USER_ID, 'test-reservation-id');
  });

  it('rejects a missing write reservation', () => {
    expect(() => assertWriteReservation({} as Request)).toThrow('The write reservation was lost');
  });

  it('rejects a released write reservation', async () => {
    let handledRequest: Request | undefined;

    const response = await request(
      buildApp(undefined, (req) => {
        handledRequest = req;
      }),
    )
      .post('/write')
      .set('Authorization', bearer);

    expect(response.status).toBe(200);
    expect(handledRequest).toBeDefined();

    expect(() => assertWriteReservation(handledRequest!)).toThrow('The write reservation was lost');
  });

  it('blocks a write when reservation renewal returns false', async () => {
    await expectRenewalFailure(() => Promise.resolve(false));
  });

  it('blocks a write when reservation renewal fails', async () => {
    await expectRenewalFailure(() => Promise.reject(new Error('Renewal failed')));
  });

  it('aborts a running handler when reservation renewal is lost', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    vi.mocked(userDAO.renewWrite).mockResolvedValue(false);

    let handlerStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      handlerStarted = resolve;
    });

    const responsePromise = request(buildApp(undefined, handlerStarted, true))
      .post('/write')
      .set('Authorization', bearer)
      .then((response) => response);

    await started;
    await vi.advanceTimersByTimeAsync(30_000);

    const response = await responsePromise;
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe('WRITE_RESERVATION_LOST');
    expect(userDAO.endWrite).toHaveBeenCalledWith(USER_ID, 'test-reservation-id');
  });
});
