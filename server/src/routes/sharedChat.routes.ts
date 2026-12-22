
import { Router } from 'express';
import type { RequestHandler } from 'express';
import type { SharedChatController } from '../controller/sharedChat.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { createSharedChatRateLimit } from '../middleware/sharedChatRateLimit.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import {
  shareIdValidators,
  sharedConversationIdValidators,
} from '../validators/sharedChat.validators.js';

/** Prevents browsers and intermediaries from caching public shares. */
const noStore: RequestHandler = (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
};

/** Creates public and authenticated shared-conversation routes. */
export function createSharedChatRouter(controller: SharedChatController): Router {
  const router = Router();

  // Public route: no authentication required.
  router.get(
    '/:shareId',
    noStore,
    createSharedChatRateLimit(),
    shareIdValidators,
    validate,
    controller.getPublic,
  );

  // All remaining routes require authentication.
  router.use(requireAuth);

  router.post(
    '/conversation/:conversationId',
    sharedConversationIdValidators,
    validate,
    controller.create,
  );

  router.get('/', controller.list);

  router.delete(
    '/:shareId',
    shareIdValidators,
    validate,
    controller.delete,
  );

  return router;
}
