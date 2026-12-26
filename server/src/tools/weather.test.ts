
import { afterEach, describe, expect, it, vi } from 'vitest';
import weather from './weather.js';

describe('weather tool', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns current weather with source artifact', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [
              {
                name: 'Mumbai',
                latitude: 19.076,
                longitude: 72.8777,
                country: 'India',
                admin1: 'Maharashtra',
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            current: {
              temperature_2m: 30,
              weather_code: 0,
            },
          }),
          { status: 200 },
        ),
      );

    vi.stubGlobal('fetch', fetchMock);

    const result = await weather.func({
      place: 'Mumbai',
    });

    if (!Array.isArray(result)) {
      throw new Error('Expected weather tool to return content and artifact.');
    }

    const [content, artifact] = result;

    expect(JSON.parse(content)).toEqual({
      place: 'Mumbai, Maharashtra, India',
      temperature: 30,
      conditions: 'Clear sky',
    });

    expect(artifact.sources).toEqual([
      {
        title: 'Open-Meteo Geocoding API',
        url: 'https://geocoding-api.open-meteo.com/',
      },
      {
        title: 'Open-Meteo Forecast API',
        url: 'https://api.open-meteo.com/',
      },
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('throws an error when location is not found', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ results: [] }), {
        status: 200,
      }),
    );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      weather.func({ place: 'UnknownPlace' }),
    ).rejects.toThrow('Unable to find the location "UnknownPlace".');

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws an error when location coordinates are invalid', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          results: [
            {
              name: 'Mumbai',
              latitude: Number.NaN,
              longitude: 72.8777,
            },
          ],
        }),
        { status: 200 },
      ),
    );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      weather.func({ place: 'Mumbai' }),
    ).rejects.toThrow(
      'Weather service returned invalid location coordinates.',
    );
  });

  it('throws an error when forecast data is incomplete', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [
              {
                name: 'Mumbai',
                latitude: 19.076,
                longitude: 72.8777,
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            current: {
              temperature_2m: 30,
            },
          }),
          { status: 200 },
        ),
      );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      weather.func({ place: 'Mumbai' }),
    ).rejects.toThrow(
      'Weather service returned incomplete current conditions.',
    );
  });

  it('throws an error when weather service returns HTTP error', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response('Internal Server Error', {
        status: 500,
      }),
    );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      weather.func({ place: 'Mumbai' }),
    ).rejects.toThrow(
      'Weather service returned an HTTP error (500).',
    );
  });

  it('throws an error when weather service returns invalid JSON', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response('Invalid JSON', {
        status: 200,
      }),
    );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      weather.func({ place: 'Mumbai' }),
    ).rejects.toThrow(
      'Weather service returned an invalid response.',
    );
  });
});
