import { tool } from 'langchain';
import { z } from 'zod';

const BASE_GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';

const BASE_FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';

const FETCH_TIMEOUT = 10_000;

interface GeocodingResult {
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  admin1?: string;
}

interface GeocodingResponse {
  results?: GeocodingResult[];
}

interface WeatherForecastResponse {
  daily: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max: number[];
  };
}

const weatherConditions: Record<number, string> = {
  0: 'Clear sky',
  1: 'Mainly clear',
  2: 'Partly cloudy',
  3: 'Overcast',
  45: 'Fog',
  48: 'Depositing rime fog',
  51: 'Light drizzle',
  53: 'Moderate drizzle',

  55: 'Dense drizzle',
  56: 'Freezing drizzle',
  57: 'Dense freezing drizzle',
  61: 'Slight rain',
  63: 'Moderate rain',
  65: 'Heavy rain',
  66: 'Light freezing rain',
  67: 'Heavy freezing rain',
  71: 'Slight snowfall',
  73: 'Moderate snowfall',
  75: 'Heavy snowfall',
  77: 'Snow grains',
  80: 'Slight rain showers',
  81: 'Moderate rain showers',
  82: 'Violent rain showers',
  85: 'Slight snow showers',
  86: 'Heavy snow showers',
  95: 'Thunderstorm',
  96: 'Thunderstorm with slight hail',
  99: 'Thunderstorm with heavy hail',
};

async function fetchJson<T>(url: string): Promise<T> {
  let response: Response;

  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error('Weather request timed out after 10 seconds.');
    }

    throw new Error('Unable to connect to the weather service.');
  }

  if (!response.ok) {
    throw new Error(`Weather service returned an HTTP error (${response.status}).`);
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new Error('Weather service returned an invalid response.');
  }
}

const inputSchema = z.object({
  place: z
    .string()
    .trim()
    .min(1, 'Place cannot be empty.')
    .max(100, 'Place name is too long.')
    .describe('City or place name, e.g. Pune'),
  days: z.number().int().min(1).max(7).default(3).describe('Number of forecast days from 1 to 7, e.g. 3'),
});

export default tool(
  async ({ place, days }) => {
    const geocodingUrl = new URL(BASE_GEOCODING_URL);
    geocodingUrl.search = new URLSearchParams({
      name: place,
      count: '1',
      language: 'en',
      format: 'json',
    }).toString();

    const geocodingData = await fetchJson<GeocodingResponse>(geocodingUrl.toString());
    const location = geocodingData.results?.[0];

    if (!location) {
      throw new Error(`Unable to find the location "${place}".`);
    }

    if (!Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)) {
      throw new Error('Weather service returned invalid location coordinates.');
    }

    const forecastUrl = new URL(BASE_FORECAST_URL);

    forecastUrl.search = new URLSearchParams({
      latitude: String(location.latitude),
      longitude: String(location.longitude),
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      timezone: 'auto',
      forecast_days: String(days),
    }).toString();

    const forecastData = await fetchJson<WeatherForecastResponse>(forecastUrl.toString());
    const daily = forecastData.daily;

    if (
      !daily ||
      !Array.isArray(daily.time) ||
      !Array.isArray(daily.temperature_2m_min) ||
      !Array.isArray(daily.temperature_2m_max) ||
      !Array.isArray(daily.precipitation_probability_max) ||
      !Array.isArray(daily.weather_code)
    ) {
      throw new Error('Weather service returned incomplete forecast data.');
    }

    const values = [daily.weather_code, daily.temperature_2m_max, daily.temperature_2m_min, daily.precipitation_probability_max];
    if (
      daily.time.length === 0 ||
      daily.time.some((date) => typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) ||
      values.some((series) => series.length !== daily.time.length || !series.every(Number.isFinite)) ||
      daily.precipitation_probability_max.some((probability) => probability < 0 || probability > 100)
    ) {
      throw new Error('Weather service returned invalid or incomplete forecast data.');
    }

    const lines = daily.time.slice(0, days).map((date, i) => {
      return `${date}: ${weatherConditions[daily.weather_code[i]] ?? 'Unknown conditions'} max ${daily.temperature_2m_max[i]}°C min ${daily.temperature_2m_min[i]}°C rain probability ${daily.precipitation_probability_max[i]}%`;
    });
    const placeName = [location.name, location.admin1, location.country].filter(Boolean).join(', ');
    return [placeName, ...lines].join('\n');
  },
  {
    name: 'weather_forecast',
    description:
      'Use when the user asks for the weather forecast, temperatures, conditions, or chance of rain for a place over the next 1 to 7 days. Looks up the location with Open-Meteo and returns a daily summary with date, conditions, min/max °C, and rain chance %.',
    schema: inputSchema,
  },
);
