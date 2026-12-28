import type { RequestHandler } from 'express';
import { config } from '../config/env.js';
import { dailyUsageDAO, nextReset } from '../DAO/dailyUsage.dao.js';
import type { DailyUsageDAO } from '../DAO/dailyUsage.dao.js';
import { sendSuccess } from '../utils/apiResponse.js';

/** Reports the signed-in user's message usage. */
export class UsageController {
  constructor(
    private readonly usage: DailyUsageDAO = dailyUsageDAO,
    private readonly dailyLimit: number | undefined = config.dailyMessageLimit,
  ) {}

  /** Returns the limit (null when there is none), today's count and the reset time. */
  today: RequestHandler = async (req, res) => {
    const now = new Date();
    const used = await this.usage.countToday(req.userId!, now);

    sendSuccess(res, 200, 'Usage retrieved', {
      limit: this.dailyLimit ?? null,
      used,
      resetAt: nextReset(now).toISOString(),
    });
  };
}