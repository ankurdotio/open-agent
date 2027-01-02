export type NiceScale = {
  min: number;
  max: number;
  step: number;
  ticks: number[];
};

const TARGET_INTERVALS = 5;
const MAX_TICKS = 12;
const EMPTY_SCALE: NiceScale = {
  min: 0,
  max: 1,
  step: 0.2,
  ticks: [0, 0.2, 0.4, 0.6, 0.8, 1],
};

function niceStep(range: number, magnitude: number): number {
  const logarithm =
    Math.log10(magnitude) + Math.log10(range) - Math.log10(TARGET_INTERVALS);
  const exponent = Math.floor(logarithm);
  const power = 10 ** exponent;
  if (power === 0) return Number.MIN_VALUE;
  if (!Number.isFinite(power)) return Number.MAX_VALUE;

  const fraction = 10 ** (logarithm - exponent);
  const multiplier = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
  const step = multiplier * power;
  return Number.isFinite(step) ? step : Number.MAX_VALUE;
}

function fromUnits(units: number, magnitude: number): number {
  const limit = Number.MAX_VALUE / magnitude;
  if (units >= limit) return Number.MAX_VALUE;
  if (units <= -limit) return -Number.MAX_VALUE;
  const value = units * magnitude;
  return Number.isFinite(value) ? value : units < 0 ? -Number.MAX_VALUE : Number.MAX_VALUE;
}

function uniqueSorted(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}

export function niceNumberScale(values: readonly number[], includeZero = false): NiceScale {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }

  if (min === Number.POSITIVE_INFINITY) return { ...EMPTY_SCALE, ticks: [...EMPTY_SCALE.ticks] };

  if (min === max) {
    if (includeZero && min !== 0) {
      min = Math.min(0, min);
      max = Math.max(0, max);
    } else if (min === 0) {
      return { ...EMPTY_SCALE, ticks: [...EMPTY_SCALE.ticks] };
    } else {
      const padding = Math.max(Math.abs(min) / 10, Number.MIN_VALUE);
      min = Math.max(-Number.MAX_VALUE, min - padding);
      max = Math.min(Number.MAX_VALUE, max + padding);
    }
  }

  if (includeZero) {
    min = Math.min(0, min);
    max = Math.max(0, max);
  }

  const magnitude = Math.max(Math.abs(min), Math.abs(max));
  const range = max / magnitude - min / magnitude;
  const step = niceStep(range, magnitude);
  const stepUnits = step / magnitude;
  const minUnits = min / magnitude;
  const maxUnits = max / magnitude;
  const minIndex = minUnits / stepUnits;
  const maxIndex = maxUnits / stepUnits;
  const canAlignToZero =
    Number.isFinite(minIndex) &&
    Number.isFinite(maxIndex) &&
    Math.abs(minIndex) <= 1_000_000_000_000 &&
    Math.abs(maxIndex) <= 1_000_000_000_000;

  let ticks: number[];
  let scaleMin: number;
  let scaleMax: number;
  if (canAlignToZero) {
    const firstIndex = Math.floor(minIndex);
    const lastIndex = Math.ceil(maxIndex);
    scaleMin = fromUnits(firstIndex * stepUnits, magnitude);
    scaleMax = fromUnits(lastIndex * stepUnits, magnitude);
    ticks = [];
    for (let index = firstIndex; index <= lastIndex && ticks.length < MAX_TICKS; index += 1) {
      ticks.push(fromUnits(index * stepUnits, magnitude));
    }
  } else {
    scaleMin = min;
    scaleMax = max;
    ticks = [scaleMin];
    const intervals = Math.min(
      MAX_TICKS - 1,
      Math.max(1, Math.ceil((maxUnits - minUnits) / stepUnits)),
    );
    for (let index = 1; index < intervals; index += 1) {
      const units = minUnits + stepUnits * index;
      if (units < maxUnits) ticks.push(fromUnits(units, magnitude));
    }
    ticks.push(scaleMax);
  }

  if (scaleMin <= 0 && scaleMax >= 0) ticks.push(0);
  return {
    min: scaleMin,
    max: scaleMax,
    step,
    ticks: uniqueSorted(ticks),
  };
}
