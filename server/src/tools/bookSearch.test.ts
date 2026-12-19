import { describe, it, expect, vi } from 'vitest';
import bookSearch from './bookSearch.js';

describe('book_search tool', async () => {
  it('should search for books by title', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        docs: [
          {
            key: '/works/OL123W',
            title: 'The White Tiger',
            author_name: ['Aravind Adiga'],
            first_publish_year: 2008,
          },
        ],
      }),
    });

    vi.stubGlobal('fetch', mockFetch);

    const result = await bookSearch.invoke({
      query: 'The White Tiger',
    });

    expect(result).toContain('The White Tiger');
    expect(mockFetch).toHaveBeenCalledOnce();

    vi.unstubAllGlobals();
  });
  it('should handle missing author', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        docs: [
          {
            key: '/works/OL123W',
            title: 'The White Tiger',
            author_name: [],
            first_publish_year: 2008,
          },
        ],
      }),
    });

    vi.stubGlobal('fetch', mockFetch);

    const result = await bookSearch.invoke({
      query: 'The White Tiger',
    });

    expect(mockFetch).toHaveBeenCalledOnce();
    expect(result).toContain('Unknown author');

    vi.unstubAllGlobals();
  });
  it('should handle missing publication year', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        docs: [
          {
            key: '/works/OL123W',
            title: 'The White Tiger',
            author_name: ['Aravind Adiga'],
          },
        ],
      }),
    });

    vi.stubGlobal('fetch', mockFetch);

    const result = await bookSearch.invoke({
      query: 'The White Tiger',
    });

    expect(mockFetch).toHaveBeenCalledOnce();
    expect(result).toContain('Unknown year');

    vi.unstubAllGlobals();
  });
  it('should return message when no books are found', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        docs: [],
      }),
    });

    vi.stubGlobal('fetch', mockFetch);

    const result = await bookSearch.invoke({
      query: 'Nonexistent Book',
    });

    expect(mockFetch).toHaveBeenCalledOnce();
    expect(result).toBe('No books found for "Nonexistent Book"');
    vi.unstubAllGlobals();
  });

  it('should call Open Library with correct URL', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        docs: [],
      }),
    });

    vi.stubGlobal('fetch', mockFetch);

    await bookSearch.invoke({
      query: 'Test Book',
    });

    expect(mockFetch).toHaveBeenCalledOnce();
    expect(mockFetch).toHaveBeenCalledWith(
      'https://openlibrary.org/search.json?q=Test+Book&limit=5&fields=key%2Ctitle%2Cauthor_name%2Cfirst_publish_year',
      { signal: expect.any(AbortSignal) },
    );
    vi.unstubAllGlobals();
  });

  it('should throw error when API request fails', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
    });

    vi.stubGlobal('fetch', mockFetch);

    await expect(
      bookSearch.invoke({
        query: 'Test Book',
      }),
    ).rejects.toThrow('OpenLibrary API request failed');

    expect(mockFetch).toHaveBeenCalledOnce();

    vi.unstubAllGlobals();
  });
});
