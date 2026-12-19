import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import hackerNewsTopStories from './hackerNewsTopStories.js';

const TOP_STORIES_URL = 'https://hacker-news.firebaseio.com/v0/topstories.json';

function itemUrl(id: number): string {
  return `https://hacker-news.firebaseio.com/v0/item/${id}.json`;
}

describe('Hacker News top stories tool', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('fetches top stories with titles, scores, and URLs, and falls back for text posts', async () => {
    const items: Record<number, unknown> = {
      101: { id: 101, title: 'Show HN: QuietChat', score: 210, url: 'https://example.com/quietchat' },
      102: { id: 102, title: 'Ask HN: Best TypeScript patterns?', score: 95 },
      103: { id: 103, title: 'Story Three', score: 80, url: 'https://example.com/3' },
      104: { id: 104, title: 'Story Four', score: 70, url: 'https://example.com/4' },
      105: { id: 105, title: 'Story Five', score: 60, url: 'https://example.com/5' },
    };

    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url === TOP_STORIES_URL) {
        return Response.json([101, 102, 103, 104, 105, 106, 107]);
      }
      const id = Number(url.match(/\/item\/(\d+)\.json$/)?.[1]);
      return Response.json(items[id] ?? null);
    });

    const result = await hackerNewsTopStories.invoke({});

    expect(result).toBe(
      [
        '1. Show HN: QuietChat (210 points) - https://example.com/quietchat',
        '2. Ask HN: Best TypeScript patterns? (95 points) - https://news.ycombinator.com/item?id=102',
        '3. Story Three (80 points) - https://example.com/3',
        '4. Story Four (70 points) - https://example.com/4',
        '5. Story Five (60 points) - https://example.com/5',
      ].join('\n'),
    );
    expect(fetch).toHaveBeenCalledTimes(6);
    expect(fetch).toHaveBeenNthCalledWith(1, TOP_STORIES_URL, { signal: expect.any(AbortSignal) });
    expect(fetch).toHaveBeenCalledWith(itemUrl(101), { signal: expect.any(AbortSignal) });
    expect(fetch).not.toHaveBeenCalledWith(itemUrl(106), expect.anything());
  });

  it('skips deleted, dead, and missing items while capping total item requests', async () => {
    const ids = Array.from({ length: 25 }, (_, index) => index + 1);
    const items: Record<number, unknown> = {
      1: { id: 1, title: 'First Story', score: 150, url: 'https://example.com/1' },
      2: { id: 2, deleted: true },
      3: null,
      4: { id: 4, dead: true, title: 'Dead Story', score: 12 },
      5: { id: 5, title: 'Second Story', score: 120, url: 'https://example.com/5' },
    };

    vi.mocked(fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url === TOP_STORIES_URL) {
        return Response.json(ids);
      }
      const id = Number(url.match(/\/item\/(\d+)\.json$/)?.[1]);
      return Response.json(items[id] ?? null);
    });

    const result = await hackerNewsTopStories.invoke({ count: 3 });

    expect(result).toBe(
      [
        '1. First Story (150 points) - https://example.com/1',
        '2. Second Story (120 points) - https://example.com/5',
      ].join('\n'),
    );
    // 1 topstories request + capped 10 item requests
    expect(fetch).toHaveBeenCalledTimes(11);
    expect(fetch).not.toHaveBeenCalledWith(itemUrl(11), expect.anything());
  });

  it('returns a clear message when no stories are available', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json([]));

    const result = await hackerNewsTopStories.invoke({ count: 5 });

    expect(result).toBe('No Hacker News top stories found.');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([0, 11])('rejects out-of-range count %s before calling fetch', async (count) => {
    await expect(hackerNewsTopStories.invoke({ count })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports HTTP errors from the top stories endpoint', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 503 }));

    await expect(hackerNewsTopStories.invoke({})).rejects.toThrow('HTTP 503');
  });

  it('reports HTTP errors from an item endpoint', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(Response.json([101]))
      .mockResolvedValueOnce(new Response(null, { status: 500 }));

    await expect(hackerNewsTopStories.invoke({ count: 1 })).rejects.toThrow('HTTP 500');
  });

  it('sets a 10-second timeout and reports timeouts clearly', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    vi.mocked(fetch).mockRejectedValue(new DOMException('Request timed out', 'TimeoutError'));

    await expect(hackerNewsTopStories.invoke({})).rejects.toThrow('timed out after 10 seconds');
    expect(timeout).toHaveBeenCalledWith(10_000);
  });

  it('reports invalid JSON responses', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('not-json'));

    await expect(hackerNewsTopStories.invoke({})).rejects.toThrow('invalid JSON');
  });

  it('reports network failures', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('fetch failed'));

    await expect(hackerNewsTopStories.invoke({})).rejects.toThrow('Could not reach Hacker News');
  });
});
