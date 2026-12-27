export type TextMatch = {
  start: number;
  end: number;
};

export type MatchDirection = 'next' | 'prev';

type LoweredMap = {
  text: string;
  indexMap: number[];
};

function buildLoweredMap(input: string): LoweredMap {
  let text = '';
  const indexMap: number[] = [];

  for (let i = 0; i < input.length; ) {
    const codePoint = input.codePointAt(i);
    if (codePoint === undefined) break;

    const char = String.fromCodePoint(codePoint);
    const charLen = char.length; // 1 for BMP, 2 for surrogate pair
    const lowered = char.toLocaleLowerCase();

    for (let j = 0; j < lowered.length; j++) {
      text += lowered[j];
      indexMap.push(i);
    }
    i += charLen;
  }

  return { text, indexMap };
}

export function findMatches(text: string, query: string): TextMatch[] {
  const needle = query.toLocaleLowerCase();
  if (!text || !needle) return [];

  const haystack = buildLoweredMap(text);
  const matches: TextMatch[] = [];
  let fromIndex = 0;

  while (fromIndex < haystack.text.length) {
    const found = haystack.text.indexOf(needle, fromIndex);
    if (found === -1) break;

    const start = haystack.indexMap[found];
    const endIdx = found + needle.length - 1;
    const lastOrigIdx = haystack.indexMap[endIdx] ?? start;
    const lastChar = String.fromCodePoint(text.codePointAt(lastOrigIdx) ?? 0);
    const end = lastOrigIdx + lastChar.length;

    matches.push({ start, end });
    fromIndex = found + needle.length;
  }
  return matches;
}

export function nextMatchIndex(current: number, total: number, direction: MatchDirection): number {
  if (total <= 0) return -1;
  if (direction === 'prev') return (current - 1 + total) % total;
  return (current + 1) % total;
}
