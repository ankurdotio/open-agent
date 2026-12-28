import { tool } from 'langchain';
import { z } from 'zod';

const TIMEOUT_MS = 10_000;

interface CountryData {
  name?: string;
  capitalCity?: string;
  region?: {
    value?: string;
  };
  incomeLevel?: {
    value?: string;
  };
}

interface IndicatorData {
  value?: number | null;
  date?: string;
}

interface WorldBankMetadata {
  message?: unknown[];
}

type WorldBankResponse<T> = [WorldBankMetadata | null, T[] | null];

async function fetchWorldBank<T>(url: string): Promise<WorldBankResponse<T>> {
  let response: Response;

  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error('World Bank API request timed out.');
    }

    throw new Error(
      `World Bank API request failed: ${error instanceof Error ? error.message : 'Unknown network error'}`,
    );
  }

  if (!response.ok) {
    throw new Error(`World Bank API request failed: HTTP ${response.status}.`);
  }

  let data: unknown;

  try {
    data = await response.json();
  } catch {
    throw new Error('World Bank API returned invalid JSON.');
  }

  if (!Array.isArray(data) || data.length < 2 || (data[1] !== null && !Array.isArray(data[1]))) {
    throw new Error('World Bank API returned an unexpected response.');
  }

  return data as WorldBankResponse<T>;
}

function formatLargeNumber(value: number): string {
  const units = [
    { threshold: 1_000_000_000_000, label: 'trillion' },
    { threshold: 1_000_000_000, label: 'billion' },
    { threshold: 1_000_000, label: 'million' },
  ];

  const unit = units.find(({ threshold }) => value >= threshold);

  if (!unit) {
    return new Intl.NumberFormat('en-US').format(value);
  }

  const formattedValue = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 2,
  }).format(value / unit.threshold);

  return `${formattedValue} ${unit.label}`;
}

function formatIndicator(
  result: PromiseSettledResult<WorldBankResponse<IndicatorData>>,
  label: string,
  formatValue: (value: number) => string,
): string {
  if (result.status !== 'fulfilled') {
    return `${label}: not available`;
  }

  const observation = result.value[1]?.find(
    (item) =>
      item.value !== null &&
      item.value !== undefined &&
      typeof item.value === 'number' &&
      typeof item.date === 'string',
  );

  if (!observation || observation.value === undefined || observation.value === null) {
    return `${label}: not available`;
  }

  return `${label}: ${formatValue(observation.value)} (${observation.date})`;
}

export default tool(
  async function ({ countryCode }) {
    const code = countryCode.toUpperCase();

    const countryUrl = `https://api.worldbank.org/v2/country/${code}?format=json`;
    const populationUrl = `https://api.worldbank.org/v2/country/${code}/indicator/SP.POP.TOTL?format=json&mrnev=1`;
    const gdpUrl = `https://api.worldbank.org/v2/country/${code}/indicator/NY.GDP.MKTP.CD?format=json&mrnev=1`;

    const [countryResult, populationResult, gdpResult] = await Promise.allSettled([
      fetchWorldBank<CountryData>(countryUrl),
      fetchWorldBank<IndicatorData>(populationUrl),
      fetchWorldBank<IndicatorData>(gdpUrl),
    ]);

    if (countryResult.status === 'rejected') {
      throw countryResult.reason instanceof Error
        ? countryResult.reason
        : new Error('Unable to fetch country information.');
    }

    const country = countryResult.value[1]?.[0];

    if (!country?.name || !country.region?.value || country.region.value === 'Aggregates') {
      throw new Error(`No country found for "${code}".`);
    }

    const population = formatIndicator(populationResult, 'Population', formatLargeNumber);

    const gdp = formatIndicator(gdpResult, 'GDP (USD)', (value) => `$${formatLargeNumber(value)}`);

    return [
      `Country: ${country.name}`,
      `Capital: ${country.capitalCity || 'not available'}`,
      `Region: ${country.region.value}`,
      `Income group: ${country.incomeLevel?.value || 'not available'}`,
      population,
      gdp,
    ].join('\n');
  },
  {
    name: 'country_facts',
    description:
      'Get a country capital, region, income group, population and GDP. Use this tool when answering questions about country profiles or comparing country populations and economies.',
    schema: z.object({
      countryCode: z
        .string()
        .regex(/^[a-zA-Z]{2}$/)
        .describe(
          'Two-letter ISO country code. Convert a country name into its ISO code before calling this tool, for example India is IN.',
        ),
    }),
  },
);
