import { describe, it, expect, vi, afterEach } from 'vitest';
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
  });
  it('should handle malformed and oversized API responses', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        docs: [
          { key: '/works/1', title: 'Book One', author_name: ['Author One'] },
          { key: '/works/2', title: 'Book Two', author_name: ['Author Two'] },
          { key: '/works/3', title: 'Book Three', author_name: ['Author Three'] },
          { key: '/works/4', title: 'Book Four', author_name: ['Author Four'] },
          { key: '/works/5', title: 'Book Five', author_name: ['Author Five'] },
          { key: '/works/6', title: 'Book Six', author_name: ['Author Six'] },
          { key: '/works/7', title: 'Book Seven', author_name: ['Author Seven'] },
          { title: 'Missing key' },
          { key: '/works/9', title: 123 },
          { key: '/works/10', title: 'Invalid author', author_name: 'Unknown' },
        ],
      }),
    });

    vi.stubGlobal('fetch', mockFetch);
    const result = await bookSearch.invoke({
      query: 'javascript',
    });

    expect(mockFetch).toHaveBeenCalledOnce();
    expect(result).toContain('Book One');
    expect(result).toContain('Book Two');
    expect(result).toContain('Book Three');
    expect(result).toContain('Book Four');
    expect(result).toContain('Book Five');
    expect(result).not.toContain('Book Six');
    expect(result).not.toContain('Book Seven');
    expect(result).not.toContain('Missing key');
    expect(result).not.toContain('Invalid author');
  });
  it('should throw error when docs array is missing', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });

    vi.stubGlobal('fetch', mockFetch);

    await expect(
      bookSearch.invoke({
        query: 'Test Book',
      }),
    ).rejects.toThrow('OpenLibrary API request failed');

    expect(mockFetch).toHaveBeenCalledOnce();
  });
  it('should throw error when all docs records are malformed', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        docs: [
          { key: 123, title: 'Invalid Book' },
          { key: '/works/OL123W', title: 456 },
        ],
      }),
    });

    vi.stubGlobal('fetch', mockFetch);

    await expect(
      bookSearch.invoke({
        query: 'Test Book',
      }),
    ).rejects.toThrow('OpenLibrary API request failed');

    expect(mockFetch).toHaveBeenCalledOnce();
  });
  it('should throw error when all docs records have invalid optional fields', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        docs: [
          {
            key: '/works/OL123W',
            title: 'Test Book',
            author_name: 'Unknown',
          },
        ],
      }),
    });

    vi.stubGlobal('fetch', mockFetch);

    await expect(
      bookSearch.invoke({
        query: 'Test Book',
      }),
    ).rejects.toThrow('OpenLibrary API request failed');

    expect(mockFetch).toHaveBeenCalledOnce();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
});
