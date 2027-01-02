import { body, param } from 'express-validator';
import { SHARE_ID_PATTERN } from '../models/sharedChat.model.js';

/** Validates a share-link create request. */
export const createShareValidators = [body('chatId').isMongoId().withMessage('Invalid chat id')];

/** Validates a share-link identifier. */
export const shareIdValidators = [param('shareId').matches(SHARE_ID_PATTERN).withMessage('Invalid share id')];
