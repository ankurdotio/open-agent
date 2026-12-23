import { Router } from 'express';
import type { MemoryController } from '../controller/memory.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { memoryIdValidators, memorySettingsValidators } from '../validators/memory.validators.js';

/** Creates the authenticated memory route group. */
export function createMemoryRouter(controller: MemoryController): Router {
  const router = Router();
  router.use(requireAuth);
  router.get('/settings', controller.settings);
  router.patch('/settings', memorySettingsValidators, validate, controller.updateSettings);
  router.get('/', controller.list);
  router.delete('/:memoryId', memoryIdValidators, validate, controller.deleteOne);
  router.delete('/', controller.deleteAll);
  return router;
}
