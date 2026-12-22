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

/** Validates a bounded, client-provided history for a temporary reply. */
export const temporaryMessageValidators = [
  body('messages').isArray({ min: 1, max: 20 }).bail()
    .custom((messages: unknown) => {
      if (!Array.isArray(messages)) return false;
      let total = 0;
      for (const message of messages) {
        if (typeof message !== 'object' || message === null
          || !['user', 'assistant'].includes(message.role)
          || typeof message.content !== 'string'
          || !message.content.trim() || message.content.length > 4000) return false;
        total += message.content.length;
      }
      return total <= 24_000 && messages.at(-1)?.role === 'user';
    }).withMessage('Provide up to 20 valid messages, ending with a user message, within 24000 characters'),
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
