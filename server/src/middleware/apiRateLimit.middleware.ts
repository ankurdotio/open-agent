import type { RequestHandler } from 'express';
import type { RedisClientType } from 'redis';
import { logJson, requestLogFields } from './requestId.middleware.js';
import { AppError } from '../utils/AppError.js';

/** Each client IP may make 100 API requests per fixed one-minute window. */
export const API_RATE_LIMIT = 100;
export const API_RATE_LIMIT_WINDOW_MS = 60_000;

/** The count for one key in the current window, and how long until that window resets. */
export interface RateLimitHit {
  count: number;
  resetMs: number;
}

/** Stores rate-limit counters. Tests inject a fake store, so they never connect to Redis. */
export interface RateLimitStore {
  increment(key: string, windowMs: number): Promise<RateLimitHit>;
}

/** Keeps counters in Redis, so every server process shares the same limit. */
export class RedisRateLimitStore implements RateLimitStore {
  constructor(private readonly client: RedisClientType) {}

  increment = async (key: string, windowMs: number): Promise<RateLimitHit> => {
    // MULTI runs these commands together. NX sets the expiry only on the window's
    // first request, so the window is not extended by later requests.
    const [count, , ttl] = await this.client
      .multi()
      .incr(`ratelimit:${key}`)
      .pExpire(`ratelimit:${key}`, windowMs, 'NX')
      .pTTL(`ratelimit:${key}`)
      .exec();
    return { count: Number(count), resetMs: Number(ttl) > 0 ? Number(ttl) : windowMs };
  };
}

/**
 * Limits API requests by client IP. When the store fails, for example because Redis is
 * down, the request is allowed and a warning is logged, so an outage does not block the API.
 */
export function createApiRateLimit({
  store,
  limit = API_RATE_LIMIT,
  windowMs = API_RATE_LIMIT_WINDOW_MS,
}: {
  store: RateLimitStore;
  limit?: number;
  windowMs?: number;
}): RequestHandler {
  return async (req, res, next) => {
    let hit: RateLimitHit;
    try {
      hit = await store.increment(`api:${req.ip ?? 'unknown'}`, windowMs);
    } catch (error) {
      logJson('warn', {
        event: 'rate_limit_store_error',
        ...requestLogFields(res),
        errorName: error instanceof Error ? error.name : typeof error,
      });
      next();
      return;
    }
    if (hit.count > limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil(hit.resetMs / 1000));
      const unit = retryAfterSeconds === 1 ? 'second' : 'seconds';
      res.setHeader('Retry-After', String(retryAfterSeconds));
      next(new AppError(429, 'TOO_MANY_REQUESTS', `Too many requests; try again in ${retryAfterSeconds} ${unit}`));
      return;
    }
    next();
  };
}
