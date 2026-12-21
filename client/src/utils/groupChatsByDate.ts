import type { Chat } from '../api/chats.ts';

export type ChatGroup = {
  heading: string;
  chats: Chat[];
};

const monthFormat = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });

function localMidnight(date: Date, days = 0): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/** Groups chats under date headings by their updatedAt in local time, newest first. */
export function groupChatsByDate(chats: readonly Chat[], now: Date): ChatGroup[] {
  const today = localMidnight(now);
  const periods = [
    { heading: 'Today', from: today },
    { heading: 'Yesterday', from: localMidnight(today, -1) },
    { heading: 'Previous 7 days', from: localMidnight(today, -7) },
    { heading: 'Previous 30 days', from: localMidnight(today, -30) },
  ];
  const sorted = [...chats].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const groups: ChatGroup[] = [];

  for (const chat of sorted) {
    const updatedAt = new Date(chat.updatedAt);
    const heading =
      periods.find((period) => updatedAt >= period.from)?.heading ?? monthFormat.format(updatedAt);
    const group = groups.find((item) => item.heading === heading);

    if (group) group.chats.push(chat);
    else groups.push({ heading, chats: [chat] });
  }

  return groups;
}
