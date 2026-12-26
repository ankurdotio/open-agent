import { body, param } from 'express-validator';
import { tools } from '../agent/toolRegistry.js';

const toolNames = new Set(tools.map((tool) => tool.name));

function validDisabledTools(value: unknown): boolean {
  return Array.isArray(value)
    && value.length <= toolNames.size
    && new Set(value).size === value.length
    && value.every((name: unknown) => typeof name === 'string' && toolNames.has(name));
}

const disabledToolsValidator = () => body('disabledTools').isArray().bail()
  .custom(validDisabledTools).withMessage('Disabled tools must contain unique registered tool names');

/** Validates a conversation route identifier. */
export const conversationIdValidators = [
  param('conversationId').isMongoId().withMessage('Invalid conversation id'),
];

/** Validates a trimmed message and the optional conversation it continues. */
export const sendMessageValidators = [
  body('content').isString().bail().trim().isLength({ min: 1, max: 4000 }).withMessage('Message must be 1–4000 characters'),
  body('conversationId').optional().isString().bail().isMongoId().withMessage('Invalid conversation id'),
  disabledToolsValidator().optional(),
];

/** Validates the conversation id and replacement title for a rename request. */
export const renameConversationValidators = [
  param('conversationId').isMongoId().withMessage('Invalid conversation id'),
  body('title').isString().bail().trim().isLength({ min: 1, max: 80 }).withMessage('Title must be 1–80 characters'),
];

/** Validates the conversation id and its replacement disabled-tool list. */
export const conversationToolsValidators = [
  param('conversationId').isMongoId().withMessage('Invalid conversation id'),
  disabledToolsValidator(),
];

/** Validates a rating ('up', 'down', or null to clear it) and an optional reason for an assistant message. */
export const messageFeedbackValidators = [
  param('conversationId').isMongoId().withMessage('Invalid conversation id'),
  param('messageId').isMongoId().withMessage('Invalid message id'),
  // A custom check because isIn() rejects null, which is how the client clears a rating.
  body('rating')
    .custom((rating) => rating === 'up' || rating === 'down' || rating === null)
    .withMessage("Rating must be 'up', 'down' or null"),
  body('reason').optional().isString().bail().trim().isLength({ max: 500 })
    .withMessage('Reason must be at most 500 characters'),
];
