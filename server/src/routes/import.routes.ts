import express, { Router } from 'express';
import type { ImportController } from '../controller/import.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { importConversationValidators } from '../validators/import.validators.js';

/** Creates the authenticated import route with a route-specific request size limit. */
export function createImportRouter(controller: ImportController): Router {
  const router = Router();
  router.use(requireAuth);
  router.post(
    '/conversation',
    express.json({ limit: '1mb' }),
    importConversationValidators,
    validate,
    controller.importConversation,
  );
  return router;
}
