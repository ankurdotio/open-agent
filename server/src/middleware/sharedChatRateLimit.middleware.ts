
import type { RequestHandler } from 'express';
import { AppError } from '../utils/AppError.js';

const WINDOW_MS = 60_000;
const LIMIT = 30;

/** Limits public shared-chat retrieval requests per IP. */
export function createSharedChatRateLimit(): RequestHandler {
  const requests = new Map<string, number[]>();

  return (req, _res, next) => {
    const now = Date.now();
    const clientIp = req.ip ?? 'unknown';

    const recent = (requests.get(clientIp) ?? []).filter(
      (timestamp) => now - timestamp < WINDOW_MS,
    );

    if (recent.length >= LIMIT) {
      next(
        new AppError(
          429,
          'TOO_MANY_REQUESTS',
          'Too many requests. Please try again shortly.',
        ),
      );
      return;
    }

    recent.push(now);
    requests.set(clientIp, recent);
    next();
  };
}
