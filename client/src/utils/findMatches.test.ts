import { describe, expect, it } from 'vitest';
import { findMatches, nextMatchIndex } from './findMatches';

describe('findMatches', () => {
  it('returns empty array when text or query is empty', () => {
    expect(findMatches('', 'hello')).toEqual([]);
    expect(findMatches('hello world', '')).toEqual([]);
    expect(findMatches('', '')).toEqual([]);
  });

  it('finds case-insensitive matches with start and end offsets', () => {
    expect(findMatches('Hi Rohit, hi there, HI!', 'hi')).toEqual([
      { start: 0, end: 2 },
      { start: 5, end: 7 },
      { start: 10, end: 12 },
      { start: 20, end: 22 },
    ]);
  });

  it('treats special characters like (, *, [, . as plain text', () => {
    expect(findMatches('call fn(a*b) [0].done', '(a*b)')).toEqual([
      { start: 7, end: 12 },
    ]);
    expect(findMatches('version 1.0.0 is live', '1.0')).toEqual([
      { start: 8, end: 11 },
    ]);
  });

  it('returns empty array when query is not found', () => {
    expect(findMatches('hello world', 'docker')).toEqual([]);
  });
});

describe('nextMatchIndex', () => {
  it('returns -1 when there are no matches', () => {
    expect(nextMatchIndex(0, 0, 'next')).toBe(-1);
    expect(nextMatchIndex(0, 0, 'prev')).toBe(-1);
  });

  it('moves forward and wraps around to 0 at the end', () => {
    expect(nextMatchIndex(0, 3, 'next')).toBe(1);
    expect(nextMatchIndex(1, 3, 'next')).toBe(2);
    expect(nextMatchIndex(2, 3, 'next')).toBe(0);
  });

  it('moves backward and wraps around to the last index at 0', () => {
    expect(nextMatchIndex(2, 3, 'prev')).toBe(1);
    expect(nextMatchIndex(1, 3, 'prev')).toBe(0);
    expect(nextMatchIndex(0, 3, 'prev')).toBe(2);
  });
});
