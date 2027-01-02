import { describe, expect, it } from 'vitest';
import { niceNumberScale } from './scale.ts';

describe('niceNumberScale', () => {
  it('uses round steps and includes zero for bar chart domains', () => {
    const scale = niceNumberScale([0, 96], true);
    expect(scale.step).toBe(20);
    expect(scale.min).toBe(0);
    expect(scale.max).toBe(100);
    expect(scale.ticks).toEqual([0, 20, 40, 60, 80, 100]);
  });

  it('returns a finite default scale for all-zero and empty inputs', () => {
    expect(niceNumberScale([0, 0], true)).toEqual({
      min: 0,
      max: 1,
      step: 0.2,
      ticks: [0, 0.2, 0.4, 0.6, 0.8, 1],
    });
    expect(niceNumberScale([])).toEqual(niceNumberScale([0]));
  });

  it('includes zero when scaling negative-only bar data', () => {
    const scale = niceNumberScale([-83, -17], true);
    expect(scale.min).toBeLessThanOrEqual(-83);
    expect(scale.max).toBe(0);
    expect(scale.ticks).toContain(0);
  });

  it('handles mixed signs without producing invalid ticks', () => {
    const scale = niceNumberScale([-23, 87], true);
    expect(scale.min).toBeLessThanOrEqual(-23);
    expect(scale.max).toBeGreaterThanOrEqual(87);
    expect(scale.ticks).toContain(0);
    expect([scale.min, scale.max, scale.step, ...scale.ticks].every(Number.isFinite)).toBe(true);
  });

  it('expands a single nonzero value to a finite domain', () => {
    const scale = niceNumberScale([42]);
    expect(scale.min).toBeLessThan(42);
    expect(scale.max).toBeGreaterThan(42);
    expect(scale.step).toBeGreaterThan(0);
    expect(scale.ticks.every(Number.isFinite)).toBe(true);
  });

  it('handles very large and opposite-sign values with bounded finite ticks', () => {
    const scale = niceNumberScale([-Number.MAX_VALUE, Number.MAX_VALUE], true);
    expect(scale.min).toBe(-Number.MAX_VALUE);
    expect(scale.max).toBe(Number.MAX_VALUE);
    expect(Number.isFinite(scale.step)).toBe(true);
    expect(scale.step).toBeGreaterThan(0);
    expect(scale.ticks.length).toBeLessThanOrEqual(12);
    expect(scale.ticks.every(Number.isFinite)).toBe(true);

    const closeLargeValues = niceNumberScale([1e300, 1.000000000000001e300]);
    expect(Number.isFinite(closeLargeValues.step)).toBe(true);
    expect(closeLargeValues.ticks.every(Number.isFinite)).toBe(true);
  });
});
