import { afterEach, describe, expect, it, vi } from 'vitest';
import weatherForecast from './weatherForecast.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('weatherForecast tool', () => {
  it('returns daily weatherForecast for a valid place', async () => {
    const mockFetch = vi.fn();

    mockFetch
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [
              {
                name: 'Pune',
                latitude: 18.52,
                longitude: 73.85,
                admin1: 'Maharashtra',
                country: 'India',
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            daily: {
              time: ['2026-12-23'],
              weather_code: [2],
              temperature_2m_max: [29],
              temperature_2m_min: [16],
              precipitation_probability_max: [10],
            },
          }),
          { status: 200 },
        ),
      );

    vi.stubGlobal('fetch', mockFetch);

    const result = await weatherForecast.invoke({ place: 'Pune', days: 1 });
    expect(result).toContain('Pune, Maharashtra, India');
    expect(result).toContain('2026-12-23: Partly cloudy');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('throws an error when the location is not found', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          daily: {
            time: ['2026-12-23'],
            weather_code: [2],
            temperature_2m_max: [29],
            temperature_2m_min: [16],
            precipitation_probability_max: [10],
          },
        }),
        { status: 200 },
      ),
    );

    vi.stubGlobal('fetch', mockFetch);

    await expect(weatherForecast.invoke({ place: 'UnknownPlace123' })).rejects.toThrow(
      'Unable to find the location',
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('throws an error when the geocoding API fails', async () => {
    const mockFetch = vi.fn().mockResolvedValueOnce(
      new Response('Service unavailable', {
        status: 503,
      }),
    );

    vi.stubGlobal('fetch', mockFetch);

    await expect(weatherForecast.invoke({ place: 'Pune' })).rejects.toThrow('HTTP error (503)');

    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('uses 3 days by default', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [{ name: 'Pune', latitude: 18.52, longitude: 73.85 }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            daily: {
              time: ['2026-12-23', '2026-12-24', '2026-12-25'],
              weather_code: [2, 2, 2],
              temperature_2m_max: [29, 30, 31],
              temperature_2m_min: [16, 17, 18],
              precipitation_probability_max: [10, 20, 30],
            },
          }),
          { status: 200 },
        ),
      );

    vi.stubGlobal('fetch', mockFetch);

    await weatherForecast.invoke({ place: 'Pune' });

    expect(String(mockFetch.mock.calls[1]?.[0])).toContain('forecast_days=3');
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  const validDaily = {
    time: ['2026-12-23', '2026-12-24'], weather_code: [2, 1],
    temperature_2m_max: [29, 30], temperature_2m_min: [16, 17],
    precipitation_probability_max: [10, 20],
  };

  function mockDaily(daily: unknown) {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({ results: [{ name: 'Pune', latitude: 18.52, longitude: 73.85 }] }))
      .mockResolvedValueOnce(Response.json({ daily })));
  }

  it.each([
    { time: [], weather_code: [], temperature_2m_max: [], temperature_2m_min: [], precipitation_probability_max: [] },
    { ...validDaily, temperature_2m_max: [29] },
    { ...validDaily, temperature_2m_min: [16, null] },
    { ...validDaily, precipitation_probability_max: [10, 120] },
  ])('rejects empty, misaligned or invalid weather data', async (daily) => {
    mockDaily(daily);
    await expect(weatherForecast.invoke({ place: 'Pune', days: 2 })).rejects.toThrow('invalid or incomplete forecast');
  });

  it('caps the result to the requested days', async () => {
    mockDaily(validDaily);
    const result = await weatherForecast.invoke({ place: 'Pune', days: 1 });
    expect(result).toContain('2026-12-23');
    expect(result).not.toContain('2026-12-24');
  });

  it('throws an error when the forecast response is incomplete', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            results: [{ name: 'Pune', latitude: 18.52, longitude: 73.85 }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ daily: {} }), {
          status: 200,
        }),
      );

    vi.stubGlobal('fetch', mockFetch);

    await expect(weatherForecast.invoke({ place: 'Pune' })).rejects.toThrow('incomplete');
  });
});
