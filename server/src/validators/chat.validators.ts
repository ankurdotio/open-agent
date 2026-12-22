import { body, param, query } from 'express-validator';

/** Validates a conversation route identifier. */
export const conversationIdValidators = [
  param('conversationId').isMongoId().withMessage('Invalid conversation id'),
];

/** Validates a trimmed message and the optional conversation it continues. */
export const sendMessageValidators = [
  body('content')
    .isString()
    .bail()
    .trim()
    .isLength({ min: 1, max: 4000 })
    .withMessage('Message must be 1–4000 characters'),
  body('conversationId').optional().isString().bail().isMongoId().withMessage('Invalid conversation id'),
];

/** Validates the conversation id and replacement title for a rename request. */
export const renameConversationValidators = [
  param('conversationId').isMongoId().withMessage('Invalid conversation id'),
  body('title')
    .isString()
    .bail()
    .trim()
    .isLength({ min: 1, max: 80 })
    .withMessage('Title must be 1–80 characters'),
];

export const searchConversationValidators = [
  query('q')
    .isString()
    .bail()
    .trim()
    .isLength({ min: 2, max: 100 })
    .withMessage('Search query must be 2–100 characters'),
];
