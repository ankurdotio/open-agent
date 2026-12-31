import { Router } from 'express';
import { requireAuth } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import {
  saveMessageValidators,
  savedMessagesValidators,
} from '../validators/chat.validators.js';
import type { ChatController } from '../controller/chat.controller.js';

export const createSaveMessageRouter = (controller: ChatController) => {
  const router = Router();

  router.use(requireAuth);

  router.patch(
    '/:conversationId/messages/:messageId/saved',
    saveMessageValidators,
    validate,
    controller.updateSavedStatus,
  );

  return router;
};

export const createSavedMessageRouter = (controller: ChatController) => {
  const router = Router();

  router.use(requireAuth);

  router.get(
    '/',
    savedMessagesValidators,
    validate,
    controller.listSavedMessages,
  );

  return router;
};