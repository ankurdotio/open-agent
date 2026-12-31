import { Router } from 'express';
import type { PromptController } from '../controller/prompt.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import {
  createPromptValidators,
  promptIdValidators,
  updatePromptValidators,
} from '../validators/prompt.validators.js';

/** Creates the authenticated saved prompt route group. */
export function createPromptRouter(controller: PromptController): Router {
  const router = Router();

  // Inputs per route (the owner always comes from the access token):
  // GET /: none. POST /: body name, text.
  // PATCH /:promptId: param promptId, body name, text.
  // DELETE /:promptId: param promptId.

  router.use(requireAuth);

  router.get('/', controller.list);
  router.post('/', createPromptValidators, validate, controller.create);
  router.patch('/:promptId', updatePromptValidators, validate, controller.update);
  router.delete('/:promptId', promptIdValidators, validate, controller.remove);

  return router;
}
