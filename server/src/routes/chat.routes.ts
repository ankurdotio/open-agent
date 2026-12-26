import { Router } from 'express';
import type { ChatController } from '../controller/chat.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import {
  archiveConversationValidators,
  conversationIdValidators,
  conversationToolsValidators,
  listConversationsValidators,
  renameConversationValidators,
  sendMessageValidators,
} from '../validators/chat.validators.js';

/** Creates the authenticated conversation route group. */
export function createChatRouter(controller: ChatController): Router {
  const router = Router();

  // Inputs per route (anything not listed is ignored; the owner always comes from the access token):
  // POST /: body content, conversationId (optional), disabledTools (optional for new chats).
  // GET /: query archived (optional).
  // PATCH /:conversationId: param conversationId, body title.
  // PATCH /:conversationId/tools: param conversationId, body disabledTools.
  // PATCH /:conversationId/archive: param conversationId, body archived.
  // GET /:conversationId and GET /:conversationId/messages: param conversationId.

  router.use(requireAuth);
  router.post('/', sendMessageValidators, validate, controller.sendMessage);
  router.get('/', listConversationsValidators, validate, controller.list);
  router.patch('/:conversationId', renameConversationValidators, validate, controller.rename);
  router.patch('/:conversationId/tools', conversationToolsValidators, validate, controller.updateTools);
  router.patch('/:conversationId/archive', archiveConversationValidators, validate, controller.archive);
  router.get('/:conversationId/messages', conversationIdValidators, validate, controller.listMessages);
  router.get('/:conversationId', conversationIdValidators, validate, controller.get);

  return router;
}