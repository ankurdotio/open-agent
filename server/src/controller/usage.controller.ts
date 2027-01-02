import type { RequestHandler } from 'express';
import { config } from '../config/env.js';
import { dailyUsageDAO, nextReset } from '../DAO/dailyUsage.dao.js';
import type { DailyUsageDAO } from '../DAO/dailyUsage.dao.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { messageDAO } from '../DAO/message.dao.js';
import type { MessageDAO } from '../DAO/message.dao.js';
import { matchedData } from 'express-validator';

/** Returns the calendar date in the requested timezone. */
function getLocalDate(date: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);

  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));

  return `${values.year}-${values.month}-${values.day}`;
}

/** Converts a local midnight in a timezone into a UTC Date. */
function localMidnightToUtc(date: string, timezone: string): Date {
  const [year, month, day] = date.split('-').map(Number);

  const target = Date.UTC(year, month - 1, day);
  let timestamp = target;

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = formatter.formatToParts(new Date(timestamp));
    const values = Object.fromEntries(parts.map((part) => [part.type, Number(part.value)]));

    const localTimestamp = Date.UTC(
      values.year,
      values.month - 1,
      values.day,
      values.hour,
      values.minute,
      values.second,
    );

    const difference = target - localTimestamp;

    if (difference === 0) break;

    timestamp += difference;
  }

  return new Date(timestamp);
}

/** Reports the signed-in user's message usage. */
export class UsageController {
  constructor(
    private readonly usage: DailyUsageDAO = dailyUsageDAO,
    private readonly dailyLimit: number | undefined = config.dailyMessageLimit,
    private readonly messages: MessageDAO = messageDAO,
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

  /** Returns historical usage statistics for the signed-in user. */
  history: RequestHandler = async (req, res) => {
    const { days = '7', timezone = 'UTC' } = matchedData<{
      days?: string;
      timezone?: string;
    }>(req, { locations: ['query'] });

    const numberOfDays = Number(days);
    const now = new Date();

    const today = getLocalDate(now, timezone);
    const todayDate = new Date(`${today}T00:00:00.000Z`);
    const startDateLabel = new Date(todayDate);

    startDateLabel.setUTCDate(startDateLabel.getUTCDate() - (numberOfDays - 1));

    const dates = Array.from({ length: numberOfDays }, (_, index) => {
      const date = new Date(startDateLabel);
      date.setUTCDate(date.getUTCDate() + index);
      return date.toISOString().slice(0, 10);
    });

    const startDate = localMidnightToUtc(dates[0], timezone);

    const tomorrow = new Date(todayDate);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);

    const endDate = localMidnightToUtc(tomorrow.toISOString().slice(0, 10), timezone);

    const summary = await this.messages.getUsageSummary(req.userId!, startDate, endDate, timezone, dates);

    sendSuccess(res, 200, 'Usage history retrieved', summary);
  };
}
