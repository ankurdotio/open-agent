import { expect, it } from 'vitest';
import { rankChats } from './rankChats.ts';

function chat(title: string, day: number) {
  return { id: String(day), title, updatedAt: new Date(2026, 0, day).toISOString() };
}

it('orders title prefixes, word prefixes and substrings by recency within each group', () => {
  const chats = [
    chat('Floorplan', 5),
    chat('Plan a trip', 1),
    chat('Team planning', 3),
    chat('Plans', 2),
    chat('Project-plan', 4),
    chat('Airplane', 6),
    chat('Shopping', 7),
  ];
  expect(rankChats(chats, ' PLAn ').map(({ id }) => id)).toEqual(['2', '1', '4', '3', '6', '5']);
  expect(rankChats(chats, 'unknown')).toEqual([]);
});

it('limits only blank searches to eight recent chats without reordering the source', () => {
  const chats = Object.freeze(Array.from({ length: 10 }, (_, i) => chat('Notes', i + 1)));
  expect(rankChats(chats, '  ')).toEqual([...chats].reverse().slice(0, 8));
  expect(rankChats(chats, 'notes')).toHaveLength(10);
});
