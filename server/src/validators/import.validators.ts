import { body } from 'express-validator';

const MAX_IMPORTED_MESSAGES = 500;
const MAX_IMPORTED_MESSAGE_CHARACTERS = 20_000;

function isValidDate(value: unknown): boolean {
  return value === null || (typeof value === 'string' && !Number.isNaN(Date.parse(value)));
}

function isImportedMessage(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const message = value as Record<string, unknown>;
  return (message.role === 'user' || message.role === 'assistant')
    && typeof message.content === 'string'
    && message.content.length <= MAX_IMPORTED_MESSAGE_CHARACTERS
    && isValidDate(message.createdAt);
}

function isImportedMessageList(value: unknown): boolean {
  return Array.isArray(value)
    && value.length <= MAX_IMPORTED_MESSAGES
    && value.every(isImportedMessage);
}

/** Validates a single imported ChatGPT conversation and all of its messages. */
export const importConversationValidators = [
  body('originalChatId')
    .isString()
    .bail()
    .isLength({ min: 1, max: 256 })
    .withMessage('Original conversation ID must be 1–256 characters'),
  body('title')
    .isString()
    .bail()
    .trim()
    .isLength({ min: 1, max: 80 })
    .withMessage('Title must be 1–80 characters'),
  body('createdAt')
    .optional()
    .custom(isValidDate)
    .withMessage('Conversation date must be a valid ISO date or null'),
  body('updatedAt')
    .optional()
    .custom(isValidDate)
    .withMessage('Conversation update date must be a valid ISO date or null'),
  body('messages')
    .custom(isImportedMessageList)
    .withMessage('Messages must contain no more than 500 user or assistant text messages of at most 20,000 characters each'),
];
