import type { Request, RequestHandler } from 'express';
import type { ClientSession } from 'mongoose';
import jwt from 'jsonwebtoken';
import { config } from '../config/env.js';
import { userDAO } from '../DAO/user.dao.js';
import { AppError } from '../utils/AppError.js';

const invalidToken = () => new AppError(401, 'INVALID_TOKEN', 'The access token is invalid');

/** Verifies the bearer access token and returns its subject. */
const readUserId = (req: Request, allowExpired = false): string => {
  const match = req.get('authorization')?.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    throw new AppError(401, 'UNAUTHORIZED', 'Authentication is required');
  }

  try {
    const payload = allowExpired
      ? jwt.verify(match[1], config.jwtAccessSecret, { ignoreExpiration: true })
      : jwt.verify(match[1], config.jwtAccessSecret);
    if (typeof payload !== 'object' || typeof payload.sub !== 'string') {
      throw invalidToken();
    }
    return payload.sub;
  } catch {
    throw invalidToken();
  }
};

type WriteReservation = {
  userId: string;
  reservationId: string;
  lost: boolean;
  released: boolean;
  handlerStarted: boolean;
  abortController: AbortController;
  renewTimer: ReturnType<typeof setInterval>;
};

const writeReservations = new WeakMap<Request, WriteReservation>();

export const assertWriteReservation = (req: Request): void => {
  const reservation = writeReservations.get(req);

  if (!reservation || reservation.lost || reservation.released) {
    throw new AppError(
      409,
      'WRITE_RESERVATION_LOST',
      'The write reservation was lost. Please retry the request.',
    );
  }
};

export const getWriteReservationSignal = (req: Request): AbortSignal => {
  const reservation = writeReservations.get(req);
  if (!reservation) {
    throw new AppError(
      409,
      'WRITE_RESERVATION_LOST',
      'The write reservation was lost. Please retry the request.',
    );
  }
  return reservation.abortController.signal;
};

export const withWriteFence = <T>(
  req: Request,
  operation: (session: ClientSession) => Promise<T>,
): Promise<T> => {
  assertWriteReservation(req);
  const reservation = writeReservations.get(req);
  if (!reservation) {
    throw new AppError(
      409,
      'WRITE_RESERVATION_LOST',
      'The write reservation was lost. Please retry the request.',
    );
  }
  return userDAO.withWriteFence(reservation.userId, reservation.reservationId, operation);
};

const releaseWriteReservation = async (req: Request): Promise<void> => {
  const reservation = writeReservations.get(req);
  if (!reservation || reservation.released) return;

  reservation.released = true;
  clearInterval(reservation.renewTimer);

  try {
    await userDAO.endWrite(reservation.userId, reservation.reservationId);
  } catch (error) {
    console.error('Failed to release authenticated write reservation', error);
  }
};

/** Keeps the reservation until the async route handler completes. */
export const withWriteReservation =
  (handler: RequestHandler): RequestHandler =>
  async (req, res, next) => {
    const reservation = writeReservations.get(req);
    if (reservation) reservation.handlerStarted = true;

    try {
      await handler(req, res, next);
    } catch (error) {
      next(error);
    } finally {
      await releaseWriteReservation(req);
    }
  };

const createAuthGuard =
  (allowDeleting: boolean): RequestHandler =>
  async (req, res, next) => {
    try {
      const userId = readUserId(req, allowDeleting);
      if (allowDeleting) {
        const user = await userDAO.findAuthState(userId);
        if (!user) throw invalidToken();
        req.userId = userId;
        next();
        return;
      }

      const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);

      if (isWrite) {
        const reservationId = await userDAO.beginWrite(userId);
        if (!reservationId) throw invalidToken();

        const reservation: WriteReservation = {
          userId,
          reservationId,
          lost: false,
          released: false,
          handlerStarted: false,
          abortController: new AbortController(),
          renewTimer: setInterval(() => {
            void userDAO
              .renewWrite(userId, reservationId)
              .then((renewed) => {
                if (!renewed) {
                  reservation.lost = true;
                  reservation.abortController.abort();
                  console.error('Authenticated write reservation was lost');
                }
              })
              .catch((error: unknown) => {
                reservation.lost = true;
                reservation.abortController.abort();
                console.error('Failed to renew authenticated write reservation', error);
              });
          }, 30 * 1000),
        };

        writeReservations.set(req, reservation);
        res.once('finish', () => {
          if (!reservation.handlerStarted) {
            void releaseWriteReservation(req);
          }
        });
        res.once('close', () => {
          if (!reservation.handlerStarted) {
            void releaseWriteReservation(req);
          }
        });
      } else {
        const user = await userDAO.findAuthState(userId);
        if (!user || user.deletingAt) throw invalidToken();
      }
      req.userId = userId;
      next();
    } catch (error) {
      next(error); // database errors stay server errors, not 401
    }
  };

export const requireAuth = createAuthGuard(false);

/** Only for DELETE /me, so a partly failed deletion can be retried. */
export const requireAuthForDeletion = createAuthGuard(true);
