export const REVIEW_RATINGS = ['again', 'hard', 'good', 'easy'] as const;
export type ReviewRating = (typeof REVIEW_RATINGS)[number];

export const MIN_EASE_FACTOR = 1.3;
export const INITIAL_EASE_FACTOR = 2.5;
/** Caps review intervals at a documented 100-year scheduling horizon. */
export const MAX_INTERVAL_DAYS = 36_500;

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1_000;
const MAX_DATE_TIME = 8_640_000_000_000_000;

export interface ReviewScheduleState {
  reviewCount: number;
  repetitions: number;
  intervalDays: number;
  easeFactor: number;
}

export interface ReviewSchedule extends ReviewScheduleState {
  dueAt: Date;
  lastReviewedAt: Date;
}

const QUALITY_BY_RATING: Record<ReviewRating, number> = {
  again: 2,
  hard: 3,
  good: 4,
  easy: 5,
};

/**
 * Applies SM-2 with Again/Hard/Good/Easy mapped to qualities 2/3/4/5.
 * Quality below 3 resets repetitions and schedules one day later; successful
 * reviews use intervals 1, 6, then round(previous interval * prior ease factor).
 * The current rating updates ease only after calculating its next interval.
 * Ease changes by 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02),
 * floored at 1.3. Intervals are capped at 36,500 days and bounded by the
 * remaining JavaScript Date range. The supplied timestamp is copied, never mutated.
 */
export function scheduleReview(
  state: ReviewScheduleState,
  rating: ReviewRating,
  reviewedAt: Date,
): ReviewSchedule {
  const quality = QUALITY_BY_RATING[rating];
  if (quality === undefined) throw new RangeError('Invalid review rating');
  const timestamp = reviewedAt.getTime();
  if (!Number.isFinite(timestamp) || MAX_DATE_TIME - timestamp < MILLISECONDS_PER_DAY) {
    throw new RangeError('Invalid review timestamp');
  }
  if (
    !Number.isSafeInteger(state.reviewCount) ||
    state.reviewCount < 0 ||
    !Number.isSafeInteger(state.repetitions) ||
    state.repetitions < 0 ||
    !Number.isSafeInteger(state.intervalDays) ||
    state.intervalDays < 0 ||
    !Number.isFinite(state.easeFactor) ||
    state.easeFactor < MIN_EASE_FACTOR
  ) {
    throw new RangeError('Invalid review state');
  }

  const qualityGap = 5 - quality;
  const failed = quality < 3;
  const repetitions = failed ? 0 : state.repetitions + 1;
  const calculatedIntervalDays = failed
    ? 1
    : repetitions === 1
      ? 1
      : repetitions === 2
        ? 6
        : Math.max(1, Math.round(state.intervalDays * state.easeFactor));
  const maxSafeIntervalDays = Math.floor((MAX_DATE_TIME - timestamp) / MILLISECONDS_PER_DAY);
  const intervalDays = Math.min(calculatedIntervalDays, MAX_INTERVAL_DAYS, maxSafeIntervalDays);
  const easeFactor = Math.max(
    MIN_EASE_FACTOR,
    state.easeFactor + 0.1 - qualityGap * (0.08 + qualityGap * 0.02),
  );
  const lastReviewedAt = new Date(timestamp);
  const dueAt = new Date(timestamp + intervalDays * MILLISECONDS_PER_DAY);
  if (!Number.isFinite(dueAt.getTime())) throw new RangeError('Scheduled due date is outside the supported range');

  return {
    reviewCount: state.reviewCount + 1,
    repetitions,
    intervalDays,
    easeFactor,
    dueAt,
    lastReviewedAt,
  };
}
