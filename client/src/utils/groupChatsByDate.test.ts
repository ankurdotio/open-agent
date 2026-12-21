import { describe, expect, it } from 'vitest';
import type { Chat } from '../api/chats.ts';
import { groupChatsByDate } from './groupChatsByDate.ts';

function chat(id: string, updatedAt: Date): Chat {
  return { id, title: id, updatedAt: updatedAt.toISOString() };
}

describe('groupChatsByDate', () => {
  const now = new Date(2026, 11, 21, 23, 30);

  it('places chats under date headings from newest to oldest', () => {
    const today = chat('today', new Date(2026, 11, 21, 9, 0));
    const yesterday = chat('yesterday', new Date(2026, 11, 20, 23, 59));
    const week = chat('week', new Date(2026, 11, 14, 0, 0));
    const month = chat('month', new Date(2026, 11, 1, 8, 0));
    const november = chat('november', new Date(2026, 10, 15, 8, 0));
    const october = chat('october', new Date(2026, 9, 3, 8, 0));

    const groups = groupChatsByDate([october, today, november, yesterday, month, week], now);

    expect(groups).toEqual([
      { heading: 'Today', chats: [today] },
      { heading: 'Yesterday', chats: [yesterday] },
      { heading: 'Previous 7 days', chats: [week] },
      { heading: 'Previous 30 days', chats: [month] },
      { heading: 'November 2026', chats: [november] },
      { heading: 'October 2026', chats: [october] },
    ]);
  });

  it('uses local midnight as the day boundary', () => {
    const midnightToday = chat('midnight-today', new Date(2026, 11, 21, 0, 0, 0, 0));
    const lateYesterday = chat('late-yesterday', new Date(2026, 11, 20, 23, 59, 59, 999));
    const midnightYesterday = chat('midnight-yesterday', new Date(2026, 11, 20, 0, 0));
    const lateTwoDaysAgo = chat('late-two-days-ago', new Date(2026, 11, 19, 23, 59));

    const groups = groupChatsByDate([lateTwoDaysAgo, midnightToday, lateYesterday, midnightYesterday], now);

    expect(groups).toEqual([
      { heading: 'Today', chats: [midnightToday] },
      { heading: 'Yesterday', chats: [lateYesterday, midnightYesterday] },
      { heading: 'Previous 7 days', chats: [lateTwoDaysAgo] },
    ]);
  });

  it('handles month and year boundaries in local time', () => {
    const newYear = new Date(2027, 0, 1, 0, 5);
    const newYearsMidnight = chat('new-years-midnight', new Date(2027, 0, 1, 0, 0));
    const lastYear = chat('last-year', new Date(2026, 11, 31, 23, 55));
    const september = chat('september', new Date(2026, 8, 20, 12, 0));

    const groups = groupChatsByDate([september, newYearsMidnight, lastYear], newYear);

    expect(groups).toEqual([
      { heading: 'Today', chats: [newYearsMidnight] },
      { heading: 'Yesterday', chats: [lastYear] },
      { heading: 'September 2026', chats: [september] },
    ]);
  });

  it('keeps the newest chat first inside a group without changing the input order', () => {
    const morning = chat('morning', new Date(2026, 11, 21, 8, 0));
    const noon = chat('noon', new Date(2026, 11, 21, 12, 0));
    const evening = chat('evening', new Date(2026, 11, 21, 19, 0));

    const groups = groupChatsByDate([morning, evening, noon], now);

    expect(groups).toEqual([{ heading: 'Today', chats: [evening, noon, morning] }]);
    expect([morning, evening, noon].map((item) => item.id)).toEqual(['morning', 'evening', 'noon']);
  });

  it('omits empty groups', () => {
    const october = chat('october', new Date(2026, 9, 3, 8, 0));

    const groups = groupChatsByDate([october], now);

    expect(groups).toEqual([{ heading: 'October 2026', chats: [october] }]);
  });

  it('keeps the day 7, 8, 30 and 31 boundaries in the right groups', () => {
    const day7 = chat('day-7', new Date(2026, 11, 14, 23, 59));
    const day8 = chat('day-8', new Date(2026, 11, 13, 0, 0));
    const day30 = chat('day-30', new Date(2026, 10, 21, 12, 0));
    const day31 = chat('day-31', new Date(2026, 10, 20, 23, 59));

    const groups = groupChatsByDate([day7, day8, day30, day31], now);

    expect(groups).toEqual([
      { heading: 'Previous 7 days', chats: [day7] },
      { heading: 'Previous 30 days', chats: [day8, day30] },
      { heading: 'November 2026', chats: [day31] },
    ]);
  });

  it('keeps chats with missing or invalid timestamps under Unknown date', () => {
    const today = chat('today', new Date(2026, 11, 21, 9, 0));
    const missing: Chat = { id: 'missing', title: 'Missing timestamp' };
    const invalid: Chat = { id: 'invalid', title: 'Invalid timestamp', updatedAt: 'not-a-date' };

    const groups = groupChatsByDate([invalid, today, missing], now);

    expect(groups).toEqual([
      { heading: 'Today', chats: [today] },
      { heading: 'Unknown date', chats: [invalid, missing] },
    ]);
  });

  it('returns no groups for an empty list', () => {
    expect(groupChatsByDate([], now)).toEqual([]);
  });
});
