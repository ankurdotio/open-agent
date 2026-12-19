import { body, query } from 'express-validator';

/** Validates and normalizes registration input. */
export const registerValidators = [
  body('name')
    .isString()
    .withMessage('Name must be a string')
    .bail()
    .trim()
    .isLength({ min: 1, max: 60 })
    .withMessage('Name must be 1–60 characters'),
  body('email')
    .isString()
    .withMessage('email must be a string')
    .bail()
    .trim()
    // Cap at 100 chars: real emails are far shorter; this rejects oversized input early
    .isLength({ max: 100 })
    .withMessage('Email is too long')
    .bail()
    .isEmail()
    .withMessage('Enter a valid email')
    .normalizeEmail(),
  body('password')
    .isString()
    .withMessage('password must be a string')
    .bail()
    .isLength({ min: 8, max: 72 })
    .withMessage('Password must be 8–72 characters'),
];

/** Validates and normalizes login input. */
export const loginValidators = [
  body('email')
    .isString()
    .withMessage('email must be a string')
    .bail()
    .trim()
    // Cap at 100 chars: real emails are far shorter; this rejects oversized input early
    .isLength({ max: 100 })
    .withMessage('Email is too long')
    .bail()
    .isEmail()
    .withMessage('Enter a valid email')
    .normalizeEmail(),
  body('password')
    .isString()
    .withMessage('password must be a string')
    .bail()
    .isLength({ min: 8, max: 72 })
    .withMessage('Password must be 8–72 characters'),
];

/** Validates the authorization code and state returned by Google. */
export const googleCallbackValidators = [
  query('code')
    .isString()
    .withMessage('code must be a string')
    .bail()
    .isLength({ min: 1, max: 2048 })
    .withMessage('code is invalid'),
  query('state')
    .isString()
    .withMessage('state must be a string')
    .bail()
    .matches(/^[a-f0-9]{64}$/)
    .withMessage('state is invalid'),
];
