import { describe, expect, it } from 'vitest';
import { validateChartJson } from './chartSchema.ts';

const validChart = {
  type: 'bar',
  title: 'Population',
  labels: ['A', 'B'],
  series: [{ name: 'People', values: [10, 20] }],
};

function check(value: unknown) {
  return validateChartJson(JSON.stringify(value));
}

describe('validateChartJson', () => {
  it.each(['bar', 'line', 'pie'])('accepts a valid %s chart', (type) => {
    const result = check({ ...validChart, type });
    expect(result.success).toBe(true);
  });

  it('returns an error result rather than throwing for malformed JSON', () => {
    expect(() => validateChartJson('{')).not.toThrow();
    expect(validateChartJson('{')).toEqual({
      success: false,
      error: 'Chart data is not valid JSON.',
    });
  });

  it('rejects unknown keys at the chart and series levels', () => {
    expect(check({ ...validChart, extra: true }).success).toBe(false);
    expect(
      check({ ...validChart, series: [{ ...validChart.series[0], extra: true }] }).success,
    ).toBe(false);
  });

  it('enforces chart type, label count, series count, and value count', () => {
    expect(check({ ...validChart, type: 'scatter' }).success).toBe(false);
    expect(check({ ...validChart, labels: [] }).success).toBe(false);
    expect(check({ ...validChart, labels: Array(51).fill('A') }).success).toBe(false);
    expect(check({ ...validChart, series: [] }).success).toBe(false);
    expect(
      check({
        ...validChart,
        series: Array.from({ length: 5 }, (_, index) => ({
          name: String(index),
          values: [1, 2],
        })),
      }).success,
    ).toBe(false);
    expect(
      check({ ...validChart, series: [{ name: 'People', values: [10] }] }).success,
    ).toBe(false);
  });

  it('rejects non-finite numbers and text longer than 80 characters', () => {
    expect(validateChartJson('{"type":"bar","title":"T","labels":["A"],"series":[{"name":"N","values":[1e400]}]}').success).toBe(false);
    expect(check({ ...validChart, title: 'T'.repeat(81) }).success).toBe(false);
    expect(check({ ...validChart, labels: ['A'.repeat(81)] }).success).toBe(false);
    expect(
      check({ ...validChart, series: [{ name: 'N'.repeat(81), values: [1, 2] }] }).success,
    ).toBe(false);
  });

  it('requires pie charts to have one nonnegative series with a positive total', () => {
    expect(
      check({
        ...validChart,
        type: 'pie',
        series: [
          { name: 'First', values: [1, 2] },
          { name: 'Second', values: [3, 4] },
        ],
      }).success,
    ).toBe(false);
    expect(
      check({
        ...validChart,
        type: 'pie',
        series: [{ name: 'People', values: [1, -1] }],
      }).success,
    ).toBe(false);
    expect(
      check({
        ...validChart,
        type: 'pie',
        series: [{ name: 'People', values: [0, 0] }],
      }).success,
    ).toBe(false);
  });
});
