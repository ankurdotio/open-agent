import { Router } from 'express';
import type { ChatController } from '../controller/chat.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import {
  conversationIdValidators,
  conversationToolsValidators,
  messageFeedbackValidators,
  renameConversationValidators,
  sendMessageValidators,
} from '../validators/chat.validators.js';

/** Creates the authenticated conversation route group. */
export function createChatRouter(controller: ChatController): Router {
  const router = Router();
  // Inputs per route (anything not listed is ignored; the owner always comes from the access token):
  // POST /: body content, conversationId (optional), disabledTools (optional for new chats). GET /: none.
  // PATCH /:conversationId: param conversationId, body title.
  // PATCH /:conversationId/tools: param conversationId, body disabledTools.
  // GET /:conversationId and GET /:conversationId/messages: param conversationId.
  // PATCH /:conversationId/messages/:messageId/feedback: params conversationId, messageId; body rating, reason.
  router.use(requireAuth);
  router.post('/', sendMessageValidators, validate, controller.sendMessage);
  router.post('/:conversationId/regenerate', conversationIdValidators, validate, controller.regenerate);
  router.get('/', controller.list);
  router.patch('/:conversationId', renameConversationValidators, validate, controller.rename);
  router.patch('/:conversationId/tools', conversationToolsValidators, validate, controller.updateTools);
  router.get('/:conversationId/messages', conversationIdValidators, validate, controller.listMessages);
  router.patch('/:conversationId/messages/:messageId/feedback', messageFeedbackValidators, validate, controller.rateMessage);
  router.get('/:conversationId', conversationIdValidators, validate, controller.get);
  return router;
}
