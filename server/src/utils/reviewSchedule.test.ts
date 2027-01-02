import { describe, expect, it } from 'vitest';
import {
  INITIAL_EASE_FACTOR,
  MAX_INTERVAL_DAYS,
  MIN_EASE_FACTOR,
  scheduleReview,
} from './reviewSchedule.js';

const reviewedAt = new Date('2027-01-01T00:00:00.000Z');
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1_000;
const MAX_DATE_TIME = 8_640_000_000_000_000;
const initialState = {
  reviewCount: 0,
  repetitions: 0,
  intervalDays: 0,
  easeFactor: INITIAL_EASE_FACTOR,
};

describe('scheduleReview', () => {
  it.each([
    ['again', 2.18, 0, 1],
    ['hard', 2.36, 1, 1],
    ['good', 2.5, 1, 1],
    ['easy', 2.6, 1, 1],
  ] as const)('schedules the initial %s rating', (rating, easeFactor, repetitions, intervalDays) => {
    const result = scheduleReview(initialState, rating, reviewedAt);

    expect(result).toMatchObject({
      reviewCount: 1,
      repetitions,
      intervalDays,
      dueAt: new Date('2027-01-02T00:00:00.000Z'),
      lastReviewedAt: reviewedAt,
    });
    expect(result.easeFactor).toBeCloseTo(easeFactor);
    expect(result.dueAt).not.toBe(reviewedAt);
  });

  it('uses SM-2 intervals for consecutive successful reviews', () => {
    const first = scheduleReview(initialState, 'good', reviewedAt);
    const second = scheduleReview(first, 'good', new Date('2027-01-02T00:00:00.000Z'));
    const third = scheduleReview(second, 'good', new Date('2027-01-08T00:00:00.000Z'));

    expect([first.intervalDays, second.intervalDays, third.intervalDays]).toEqual([1, 6, 15]);
    expect([first.reviewCount, second.reviewCount, third.reviewCount]).toEqual([1, 2, 3]);
    expect(third.dueAt).toEqual(new Date('2027-01-23T00:00:00.000Z'));
  });

  it('calculates the next interval with the previous ease factor before updating ease', () => {
    const result = scheduleReview(
      { reviewCount: 2, repetitions: 2, intervalDays: 6, easeFactor: 2.5 },
      'hard',
      reviewedAt,
    );

    expect(result.intervalDays).toBe(15);
    expect(result.easeFactor).toBeCloseTo(2.36);
  });

  it('resets the successful repetition streak on Again but retains total review count', () => {
    const prior = {
      reviewCount: 4,
      repetitions: 3,
      intervalDays: 15,
      easeFactor: 2.4,
    };

    const result = scheduleReview(prior, 'again', reviewedAt);

    expect(result).toMatchObject({ reviewCount: 5, repetitions: 0, intervalDays: 1 });
    expect(prior).toEqual({ reviewCount: 4, repetitions: 3, intervalDays: 15, easeFactor: 2.4 });
  });

  it('never lowers the ease factor below the SM-2 minimum', () => {
    const result = scheduleReview(
      { ...initialState, easeFactor: MIN_EASE_FACTOR },
      'again',
      reviewedAt,
    );

    expect(result.easeFactor).toBe(MIN_EASE_FACTOR);
  });

  it('caps intervals during repeated Easy reviews', () => {
    let state = {
      reviewCount: 3,
      repetitions: 3,
      intervalDays: MAX_INTERVAL_DAYS - 1,
      easeFactor: INITIAL_EASE_FACTOR,
    };

    for (let index = 0; index < 100; index += 1) {
      const next = scheduleReview(state, 'easy', new Date(reviewedAt.getTime() + index * MILLISECONDS_PER_DAY));
      expect(Number.isFinite(next.dueAt.getTime())).toBe(true);
      expect(next.intervalDays).toBeLessThanOrEqual(MAX_INTERVAL_DAYS);
      state = next;
    }

    expect(state.intervalDays).toBe(MAX_INTERVAL_DAYS);
  });

  it('caps unusually large existing intervals', () => {
    const result = scheduleReview(
      {
        reviewCount: 3,
        repetitions: 3,
        intervalDays: Number.MAX_SAFE_INTEGER,
        easeFactor: INITIAL_EASE_FACTOR,
      },
      'easy',
      reviewedAt,
    );

    expect(result.intervalDays).toBe(MAX_INTERVAL_DAYS);
    expect(Number.isFinite(result.dueAt.getTime())).toBe(true);
  });

  it('allows a valid due date exactly at the maximum JavaScript Date boundary', () => {
    const boundaryReviewDate = new Date(MAX_DATE_TIME - MAX_INTERVAL_DAYS * MILLISECONDS_PER_DAY);
    const result = scheduleReview(
      {
        reviewCount: 3,
        repetitions: 3,
        intervalDays: MAX_INTERVAL_DAYS,
        easeFactor: INITIAL_EASE_FACTOR,
      },
      'easy',
      boundaryReviewDate,
    );

    expect(result.intervalDays).toBe(MAX_INTERVAL_DAYS);
    expect(result.dueAt.getTime()).toBe(MAX_DATE_TIME);
  });

  it('rejects an invalid review timestamp', () => {
    expect(() => scheduleReview(initialState, 'good', new Date(Number.NaN))).toThrow(
      'Invalid review timestamp',
    );
    expect(() => scheduleReview(initialState, 'good', new Date(MAX_DATE_TIME))).toThrow(
      'Invalid review timestamp',
    );
  });
});
