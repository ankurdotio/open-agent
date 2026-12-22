
import { param } from 'express-validator';

/** Validates the source conversation ID. */
export const sharedConversationIdValidators = [
  param('conversationId')
    .isMongoId()
    .withMessage('Invalid conversation id'),
];

/** Validates the public share ID. */
export const shareIdValidators = [
  param('shareId')
    .isHexadecimal()
    .isLength({ min: 64, max: 64 })
    .withMessage('Invalid share ID'),
];
