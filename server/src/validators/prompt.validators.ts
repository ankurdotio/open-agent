import { body, param } from 'express-validator';
import { MAX_PROMPT_TEXT_LENGTH, PROMPT_NAME_PATTERN } from '../models/prompt.model.js';

const nameValidator = () =>
  body('name')
    .isString()
    .bail()
    .trim()
    .matches(PROMPT_NAME_PATTERN)
    .withMessage('Name must be 1–30 lowercase letters, digits or hyphens');

const textValidator = () =>
  body('text')
    .isString()
    .bail()
    .trim()
    .isLength({ min: 1, max: MAX_PROMPT_TEXT_LENGTH })
    .withMessage(`Text must be 1–${MAX_PROMPT_TEXT_LENGTH.toLocaleString('en-US')} characters`);

/** Validates a saved prompt create request. */
export const createPromptValidators = [nameValidator(), textValidator()];

/** Validates a saved prompt update request. */
export const updatePromptValidators = [
  param('promptId').isMongoId().withMessage('Invalid prompt id'),
  nameValidator(),
  textValidator(),
];

/** Validates a saved prompt identifier. */
export const promptIdValidators = [param('promptId').isMongoId().withMessage('Invalid prompt id')];
