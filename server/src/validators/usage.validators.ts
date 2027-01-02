import { query } from 'express-validator';

/** Validates the requested usage history period and timezone. */
export const usageSummaryValidators = [
  query('days')
    .optional()
    .isIn(['7', '30'])
    .withMessage('Days must be either 7 or 30'),

  query('timezone')
    .optional()
    .isString()
    .bail()
    .trim()
    .notEmpty()
    .withMessage('Timezone must be a non-empty string')
    .bail()
    .custom((value: string) => {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: value });
        return true;
      } catch {
        return false;
      }
    })
    .withMessage('Invalid timezone'),
];
