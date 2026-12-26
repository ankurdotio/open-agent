
import { describe, expect, it } from 'vitest';
import { normalizeSources, withSources } from './sources.js';

describe('normalizeSources', () => {
  it('should keep valid HTTPS sources', () => {
    const sources = [
      {
        title: 'Open-Meteo',
        url: 'https://open-meteo.com/',
      },
    ];

    expect(normalizeSources(sources)).toEqual(sources);
  });

  it('should reject non-HTTPS URLs', () => {
    const sources = [
      { title: 'HTTP', url: 'http://example.com' },
      { title: 'FTP', url: 'ftp://example.com' },
    ];

    expect(normalizeSources(sources)).toEqual([]);
  });

  it('should reject invalid URLs', () => {
    const sources = [
      { title: 'Invalid', url: 'not-a-valid-url' },
    ];

    expect(normalizeSources(sources)).toEqual([]);
  });

  it('should remove duplicate URLs', () => {
    const sources = [
      { title: 'Source 1', url: 'https://example.com' },
      { title: 'Source 2', url: 'https://example.com' },
      { title: 'Source 3', url: 'https://other.com' },
    ];

    expect(normalizeSources(sources)).toEqual([
      { title: 'Source 1', url: 'https://example.com/' },
      { title: 'Source 3', url: 'https://other.com/' },
    ]);
  });

  it('should keep a maximum of five sources', () => {
    const sources = Array.from({ length: 7 }, (_, index) => ({
      title: `Source ${index + 1}`,
      url: `https://example${index + 1}.com`,
    }));

    expect(normalizeSources(sources)).toHaveLength(5);
  });

  it('should reject sources with empty titles', () => {
    const sources = [
      { title: '   ', url: 'https://example.com' },
    ];

    expect(normalizeSources(sources)).toEqual([]);
  });

  it('should trim source titles', () => {
    const sources = [
      { title: '  Example  ', url: 'https://example.com' },
    ];

    expect(normalizeSources(sources)).toEqual([
      { title: 'Example', url: 'https://example.com/' },
    ]);
  });

  it('should return an empty array when no sources are provided', () => {
    expect(normalizeSources([])).toEqual([]);
  });
});

describe('withSources', () => {
  it('should return content and normalized sources separately', () => {
    const result = withSources('Weather is sunny.', [
      {
        title: 'Open-Meteo',
        url: 'https://open-meteo.com/',
      },
    ]);

    expect(result).toEqual([
      'Weather is sunny.',
      {
        sources: [
          {
            title: 'Open-Meteo',
            url: 'https://open-meteo.com/',
          },
        ],
      },
    ]);
  });

  it('should return empty sources when no sources are provided', () => {
    expect(withSources('Hello', [])).toEqual([
      'Hello',
      { sources: [] },
    ]);
  });
});
