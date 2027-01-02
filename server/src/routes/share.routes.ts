import { Router } from 'express';
import type { ShareController } from '../controller/share.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { createShareValidators, shareIdValidators } from '../validators/share.validators.js';

/** Creates the authenticated share-link route group (mounted at /api/share). */
export function createShareRouter(controller: ShareController): Router {
  const router = Router();

  // Inputs per route (the owner always comes from the access token):
  // POST /: body chatId. GET /: none. DELETE /:shareId: param shareId.

  router.use(requireAuth);

  router.post('/', createShareValidators, validate, controller.create);
  router.get('/', controller.list);
  router.delete('/:shareId', shareIdValidators, validate, controller.remove);

  return router;
}

/** Creates the public share-link route group (mounted at /api/shared). */
export function createSharedRouter(controller: ShareController): Router {
  const router = Router();

  // GET /:shareId: param shareId. No sign-in: anyone with the link may read
  // the snapshot, so this group is rate-limited where it is mounted.

  router.get('/:shareId', shareIdValidators, validate, controller.getPublic);

  return router;
}
