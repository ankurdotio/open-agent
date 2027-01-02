import { describe, expect, it } from 'vitest';
import { normalizeSources, withSources } from './sources.js';

const allowedHosts = ['api.open-meteo.com'];

describe('normalizeSources', () => {
  it('should keep valid HTTPS sources from allowed hosts', () => {
    const sources = [
      {
        title: 'Open-Meteo',
        url: 'https://api.open-meteo.com/',
      },
    ];

    expect(normalizeSources(sources, allowedHosts)).toEqual(sources);
  });

  it('should reject non-HTTPS URLs', () => {
    const sources = [
      { title: 'HTTP', url: 'http://api.open-meteo.com' },
      { title: 'FTP', url: 'ftp://api.open-meteo.com' },
    ];

    expect(normalizeSources(sources, allowedHosts)).toEqual([]);
  });

  it('should reject invalid URLs', () => {
    const sources = [
      { title: 'Invalid', url: 'not-a-valid-url' },
    ];

    expect(normalizeSources(sources, allowedHosts)).toEqual([]);
  });

  it('should reject URLs from unknown hosts', () => {
    const sources = [
      { title: 'Unknown', url: 'https://evil.example.com/' },
    ];

    expect(normalizeSources(sources, allowedHosts)).toEqual([]);
  });

  it('should reject localhost and private IP destinations', () => {
    const sources = [
      { title: 'Localhost', url: 'https://localhost/' },
      { title: 'Loopback', url: 'https://127.0.0.1/' },
      { title: 'Private IP', url: 'https://192.168.1.1/' },
      { title: 'Private network', url: 'https://10.0.0.1/' },
    ];

    expect(normalizeSources(sources, allowedHosts)).toEqual([]);
  });

  it('should reject URLs containing credentials', () => {
    const sources = [
      {
        title: 'Credentials',
        url: 'https://user:password@api.open-meteo.com/',
      },
    ];

    expect(normalizeSources(sources, allowedHosts)).toEqual([]);
  });

  it('should reject URLs containing query strings', () => {
    const sources = [
      {
        title: 'Secret query',
        url: 'https://api.open-meteo.com/?api_key=secret123',
      },
    ];

    expect(normalizeSources(sources, allowedHosts)).toEqual([]);
  });

  it('should reject URLs containing fragments', () => {
    const sources = [
      {
        title: 'Fragment',
        url: 'https://api.open-meteo.com/#token',
      },
    ];

    expect(normalizeSources(sources, allowedHosts)).toEqual([]);
  });

  it('should reject URLs containing custom ports', () => {
    const sources = [
      {
        title: 'Custom port',
        url: 'https://api.open-meteo.com:8080/',
      },
    ];

    expect(normalizeSources(sources, allowedHosts)).toEqual([]);
  });

  it('should remove duplicate URLs', () => {
    const sources = [
      { title: 'Source 1', url: 'https://api.open-meteo.com/' },
      { title: 'Source 2', url: 'https://api.open-meteo.com/' },
      { title: 'Source 3', url: 'https://api.open-meteo.com/forecast' },
    ];

    expect(normalizeSources(sources, allowedHosts)).toEqual([
      { title: 'Source 1', url: 'https://api.open-meteo.com/' },
      { title: 'Source 3', url: 'https://api.open-meteo.com/forecast' },
    ]);
  });

  it('should keep a maximum of five sources', () => {
    const sources = Array.from({ length: 7 }, (_, index) => ({
      title: `Source ${index + 1}`,
      url: `https://api.open-meteo.com/path${index + 1}`,
    }));

    expect(normalizeSources(sources, allowedHosts)).toHaveLength(5);
  });

  it('should reject sources with empty titles', () => {
    const sources = [
      { title: '   ', url: 'https://api.open-meteo.com/' },
    ];

    expect(normalizeSources(sources, allowedHosts)).toEqual([]);
  });

  it('should trim source titles', () => {
    const sources = [
      { title: '  Example  ', url: 'https://api.open-meteo.com/' },
    ];

    expect(normalizeSources(sources, allowedHosts)).toEqual([
      { title: 'Example', url: 'https://api.open-meteo.com/' },
    ]);
  });

  it('should return an empty array when no sources are provided', () => {
    expect(normalizeSources([], allowedHosts)).toEqual([]);
  });
});

describe('withSources', () => {
  it('should return content and normalized sources separately', () => {
    const result = withSources(
      'Weather is sunny.',
      [
        {
          title: 'Open-Meteo',
          url: 'https://api.open-meteo.com/',
        },
      ],
      allowedHosts,
    );

    expect(result).toEqual([
      'Weather is sunny.',
      {
        sources: [
          {
            title: 'Open-Meteo',
            url: 'https://api.open-meteo.com/',
          },
        ],
      },
    ]);
  });

  it('should return empty sources when no sources are provided', () => {
    expect(withSources('Hello', [], allowedHosts)).toEqual([
      'Hello',
      { sources: [] },
    ]);
  });
});