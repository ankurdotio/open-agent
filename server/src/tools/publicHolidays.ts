
import { tool } from 'langchain';
import validator from 'validator';
import { z } from 'zod';
import { combineAbortSignal } from '../utils/toolSignal.js';
import { withSources } from './sources.js';

const CALENDARIFIC_API_URL = 'https://calendarific.com/api/v2/holidays';

const countryCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2}$/)
  .toUpperCase()
  .refine(validator.isISO31661Alpha2, 'Invalid ISO country code');

const holidaySchema = z.object({
  name: z.string().trim().min(1),
  date: z.object({ iso: z.iso.date() }),
});

const responseSchema = z.object({
  meta: z.object({ code: z.literal(200) }),
  response: z.object({ holidays: z.array(holidaySchema) }),
});

export default tool(
  async ({ country, year }, config) => {
    const apiKey = process.env.CALENDARIFIC_API_KEY?.trim();

    if (!apiKey) {
      throw new Error('Set CALENDARIFIC_API_KEY to look up public holidays.');
    }

    const params = new URLSearchParams({
      api_key: apiKey,
      country,
      year: String(year),
      type: 'national',
    });

    const res = await fetch(`${CALENDARIFIC_API_URL}?${params}`, {
      signal: combineAbortSignal(config?.signal, 10_000),
    });

    if (!res.ok) {
      throw new Error(`Calendarific lookup failed (HTTP ${res.status}).`);
    }

    const result = responseSchema.safeParse(await res.json());

    if (!result.success) {
      throw new Error('Invalid holiday response from Calendarific.');
    }

    const holidays = result.data.response.holidays;

    const content =
      holidays.length === 0
        ? 'No public holidays found.'
        : holidays
            .map((holiday) => `${holiday.date.iso} - ${holiday.name}`)
            .join('\n');

    return withSources(content, [
      {
        title: 'Calendarific Public Holidays API',
        url: 'https://calendarific.com/',
      },
    ],
    ['calendarific.com'],
  );
  },
  {
    name: 'public_holidays',
    description: 'List public holidays when asked about a specific country and year.',
    schema: z.object({
      country: countryCode.describe('Two-letter ISO country code, e.g. IN'),
      year: z.int().min(1000).max(9999).describe('Four-digit year, e.g. 2026'),
    }),
    responseFormat: 'content_and_artifact',
  },
);
