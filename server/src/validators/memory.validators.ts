import { body, param } from 'express-validator';

export const memoryIdValidators = [param('memoryId').isMongoId().withMessage('Invalid memory id')];
export const memorySettingsValidators = [
  body('memoryEnabled').isBoolean().withMessage('memoryEnabled must be a boolean').toBoolean(),
];
export const memorySaveValidators = [
  body('content')
    .isString()
    .withMessage('Memory content must be text')
    .trim()
    .notEmpty()
    .withMessage('Memory cannot be empty')
    .isLength({ max: 200 })
    .withMessage('Memory must be 200 characters or fewer'),
  body('messageId').isMongoId().withMessage('Invalid assistant message id'),
];
