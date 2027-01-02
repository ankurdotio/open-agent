export type ChartType = 'bar' | 'line' | 'pie';

export type ChartSeries = {
  name: string;
  values: number[];
};

export type ChartDefinition = {
  type: ChartType;
  title: string;
  labels: string[];
  series: ChartSeries[];
};

export type ChartValidationResult =
  | { success: true; data: ChartDefinition }
  | { success: false; error: string };

const MAX_TEXT_LENGTH = 80;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && actual.every((key) => keys.includes(key));
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && [...value].length <= MAX_TEXT_LENGTH;
}

function isChartType(value: unknown): value is ChartType {
  return value === 'bar' || value === 'line' || value === 'pie';
}

function isLabels(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= 50 &&
    value.every(isText)
  );
}

function isValues(value: unknown, labelCount: number): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === labelCount &&
    value.every((entry: unknown) => typeof entry === 'number' && Number.isFinite(entry))
  );
}

function isSeries(value: unknown, labelCount: number): value is ChartSeries {
  return (
    isRecord(value) &&
    hasExactKeys(value, ['name', 'values']) &&
    isText(value.name) &&
    isValues(value.values, labelCount)
  );
}

function isSeriesList(value: unknown, labelCount: number): value is ChartSeries[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= 4 &&
    value.every((series: unknown) => isSeries(series, labelCount))
  );
}

function error(message: string): ChartValidationResult {
  return { success: false, error: message };
}

export function validateChartJson(json: string): ChartValidationResult {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return error('Chart data is not valid JSON.');
  }

  if (!isRecord(value) || !hasExactKeys(value, ['type', 'title', 'labels', 'series'])) {
    return error('Chart data must contain only type, title, labels, and series.');
  }
  const { type, title, labels, series } = value;
  if (!isChartType(type)) {
    return error('Chart type must be bar, line, or pie.');
  }
  if (!isText(title)) {
    return error('Chart title must be text no longer than 80 characters.');
  }
  if (!isLabels(labels)) {
    return error('Chart labels must contain 1 to 50 text values of at most 80 characters.');
  }
  if (!isSeriesList(series, labels.length)) {
    return error('Chart series must contain 1 to 4 named series matching the label count.');
  }

  if (type === 'pie') {
    if (series.length !== 1) {
      return error('Pie charts must have exactly one series.');
    }
    const pieValues = series[0].values;
    if (pieValues.some((entry) => entry < 0)) {
      return error('Pie chart values cannot be negative.');
    }
    if (!pieValues.some((entry) => entry > 0)) {
      return error('Pie chart values must have a total above zero.');
    }
  }

  return {
    success: true,
    data: {
      type,
      title,
      labels,
      series,
    },
  };
}
