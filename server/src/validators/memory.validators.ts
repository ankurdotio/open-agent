import { body, param } from 'express-validator';

export const memoryIdValidators = [param('memoryId').isMongoId().withMessage('Invalid memory id')];
export const memorySettingsValidators = [body('memoryEnabled').isBoolean().withMessage('memoryEnabled must be a boolean').toBoolean()];
