
import { afterEach, describe, expect, it, vi } from 'vitest';
import devArticles from './devArticles.js';

afterEach(() => {
  vi.unstubAllGlobals(); // Resets all global variables that were mocked or replaced
});

describe('DEV articles tool', () => {
  it('returns DEV.to articles for the given tag', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            title: 'Learning TypeScript',
            user: { name: 'Shruti' },
            reading_time_minutes: 5,
            positive_reactions_count: 20,
            url: 'https://dev.to/shruti/learning-typescript',
          },
        ]),
      ),
    );

    vi.stubGlobal('fetch', fetchMock);

    const result = await devArticles.invoke({ tag: 'javascript' });

    expect(result).toContain('Learning TypeScript');

    expect(fetchMock).toHaveBeenCalledWith(
      'https://dev.to/api/articles?tag=javascript&top=7&per_page=3',
      expect.objectContaining({
        signal: expect.any(AbortSignal),
      }),
    );
  });
 // invalid Article
  it('returns a message when no articles are found', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([])),
    );

    vi.stubGlobal('fetch', fetchMock);

    const result = await devArticles.invoke({ tag: 'javascript' });

    expect(result).toBe(
      'No popular DEV articles found for "javascript" in the last 7 days.',
    );
  });

  it('throws an error when an article has an invalid URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            title: 'Learning TypeScript',
            user: { name: 'Shruti' },
            reading_time_minutes: 5,
            positive_reactions_count: 20,
            url: 'https://example.com/article',
          },
        ]),
      ),
    );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      devArticles.invoke({ tag: 'javascript' }),
    ).rejects.toThrow('Invalid article URL returned by DEV.to.');
  });
// Failed
  it('throws an error when API response fails', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('Internal Server Error', {
        status: 500,
      }),
    );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      devArticles.invoke({ tag: 'javascript' }),
    ).rejects.toThrow('DEV.to API Error:500');
  });
  it('uses default values for days and limit', async () => {
   const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify([])),
    );
    
    vi.stubGlobal('fetch', fetchMock);
   await devArticles.invoke({ tag: 'javascript' });
      expect(fetchMock).toHaveBeenCalledWith(
    'https://dev.to/api/articles?tag=javascript&top=7&per_page=3',
    expect.objectContaining({
      signal: expect.any(AbortSignal),
    }),
      )
});
});
