import type { Chat } from '../api/chats.ts';

function matchRank(title: string, query: string) {
  if (title.startsWith(query)) return 0;
  if (!title.includes(query)) return -1;
  // Include punctuation as a word boundary, including in hyphenated titles.
  const words = title.matchAll(/[\p{L}\p{N}]+/gu);
  for (const word of words) {
    if (title.startsWith(query, word.index)) return 1;
  }
  return 2;
}

export function rankChats(chats: readonly Chat[], query: string): Chat[] {
  const search = query.trim().toLowerCase();
  const matches = chats
    .map((chat) => ({
      chat,
      rank: matchRank((chat.title || 'New chat').toLowerCase(), search),
      time: Date.parse(chat.updatedAt ?? '') || 0,
    }))
    .filter(({ rank }) => rank >= 0)
    .sort((a, b) => a.rank - b.rank || b.time - a.time)
    .map(({ chat }) => chat);
  return search ? matches : matches.slice(0, 8);
}
