export interface TextMatch {
  start: number;
  end: number;
}

export function findMatches(text: string, query: string): TextMatch[] {
  if (!query || !text) return [];

  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const matches: TextMatch[] = [];

  let from = 0;
  while (from <= lowerText.length - lowerQuery.length) {
    const start = lowerText.indexOf(lowerQuery, from);
    if (start === -1) break;

    matches.push({ start, end: start + lowerQuery.length });
    from = start + lowerQuery.length;
  }

  return matches;
}

export function nextMatchIndex(
  current: number,
  total: number,
  direction: 'next' | 'prev',
): number {
  if (total === 0) return -1;

  let next = current;

  if (direction === 'next') {
    next++;
  } else {
    next--;
  }

  if (next >= total) next = 0;
  if (next < 0) next = total - 1;

  return next;
}
