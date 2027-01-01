import { Router } from 'express';
import type { UsageController } from '../controller/usage.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';

/** Creates the authenticated usage routes. */
export function createUsageRouter(controller: UsageController): Router {
  const router = Router();

  router.use(requireAuth);
  router.get('/today', controller.today);

  return router;
}