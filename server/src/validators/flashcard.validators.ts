import { body, param, query } from 'express-validator';
import type { FlashcardContent } from '../models/flashcard.model.js';
import { REVIEW_RATINGS } from '../utils/reviewSchedule.js';

const MAX_FLASHCARD_BATCH_SIZE = 10;
const MAX_DUE_CARD_LIMIT = 100;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: unknown, allowed: readonly string[]): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).every((key) => allowed.includes(key));
}

function validCard(value: unknown): value is FlashcardContent {
  return (
    hasOnlyKeys(value, ['front', 'back']) &&
    Object.keys(value).length === 2 &&
    typeof value.front === 'string' &&
    value.front.trim().length > 0 &&
    value.front.trim().length <= 300 &&
    typeof value.back === 'string' &&
    value.back.trim().length > 0 &&
    value.back.trim().length <= 1_000
  );
}

function validCardBatch(value: unknown): value is FlashcardContent[] {
  return Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= MAX_FLASHCARD_BATCH_SIZE &&
    value.every(validCard);
}

function validEditBody(value: unknown): boolean {
  if (!hasOnlyKeys(value, ['front', 'back']) || Object.keys(value).length === 0) return false;
  if ('front' in value && (
    typeof value.front !== 'string' ||
    value.front.trim().length === 0 ||
    value.front.trim().length > 300
  )) return false;
  if ('back' in value && (
    typeof value.back !== 'string' ||
    value.back.trim().length === 0 ||
    value.back.trim().length > 1_000
  )) return false;
  return true;
}

export const generateFlashcardValidators = [
  body().custom((value) => hasOnlyKeys(value, ['answer']) && Object.keys(value).length === 1)
    .withMessage('Only an answer may be provided'),
  body('answer')
    .isString()
    .bail()
    .trim()
    .isLength({ min: 1 })
    .withMessage('Answer must not be empty'),
];

export const createFlashcardValidators = [
  body().custom((value) => hasOnlyKeys(value, ['cards']) && Object.keys(value).length === 1)
    .withMessage('Only cards may be provided'),
  body('cards')
    .custom(validCardBatch)
    .withMessage('Cards must contain 1–10 cards with valid fronts and backs'),
];

export const flashcardIdValidators = [
  param('cardId').isMongoId().withMessage('Invalid flashcard id'),
];

export const editFlashcardValidators = [
  ...flashcardIdValidators,
  body().custom(validEditBody).withMessage('Provide only a valid front and/or back'),
  body('front').optional().isString().bail().trim().isLength({ min: 1, max: 300 })
    .withMessage('Front must be 1–300 characters'),
  body('back').optional().isString().bail().trim().isLength({ min: 1, max: 1_000 })
    .withMessage('Back must be 1–1,000 characters'),
];

export const reviewFlashcardValidators = [
  ...flashcardIdValidators,
  body().custom((value) =>
    hasOnlyKeys(value, ['rating', 'version']) &&
    Object.keys(value).length === 2,
  ).withMessage('Only a rating and expected version may be provided'),
  body('rating').isString().bail().isIn(REVIEW_RATINGS)
    .withMessage(`Rating must be one of: ${REVIEW_RATINGS.join(', ')}`),
  body('version')
    .custom((value) => typeof value === 'number' && Number.isInteger(value) && value >= 0)
    .withMessage('Version must be a non-negative integer'),
];

export const dueFlashcardValidators = [
  query('limit')
    .optional()
    .isInt({ min: 1, max: MAX_DUE_CARD_LIMIT })
    .bail()
    .toInt()
    .withMessage(`Limit must be an integer from 1 to ${MAX_DUE_CARD_LIMIT}`),
];
