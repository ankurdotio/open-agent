import { Router } from 'express';
import type { ChatController } from '../controller/chat.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import {
  archiveConversationValidators,
  branchMessageValidators,
  conversationIdValidators,
  conversationStyleValidators,
  conversationToolsValidators,
  listConversationsValidators,
  messageFeedbackValidators,
  pinConversationValidators,
  renameConversationValidators,
  searchConversationValidators,
  sendMessageValidators,
  translateMessageValidators,
} from '../validators/chat.validators.js';

/** Creates the authenticated conversation route group. */
export function createChatRouter(controller: ChatController): Router {
  const router = Router();

  // Inputs per route (anything not listed is ignored; the owner always comes from the access token):
  // POST /: body content, conversationId (optional), disabledTools and style (optional for new chats).
  // GET /: query archived (optional).
  // PATCH /:conversationId: param conversationId, body title.
  // DELETE /:conversationId: param conversationId.
  // PATCH /:conversationId/pin: param conversationId, body pinned.
  // PATCH /:conversationId/tools: param conversationId, body disabledTools.
  // PATCH /:conversationId/style: param conversationId, body style.
  // PATCH /:conversationId/archive: param conversationId, body archived.
  // POST /:conversationId/messages/:messageId/branch: param conversationId and messageId.
  // POST /:conversationId/messages/:messageId/translate: param conversationId and messageId, body language.
  // GET /:conversationId and GET /:conversationId/messages: param conversationId.
  // PATCH /:conversationId/messages/:messageId/feedback: params conversationId, messageId; body rating, reason.

  router.use(requireAuth);

  router.post('/', sendMessageValidators, validate, controller.sendMessage);
  router.post('/:conversationId/regenerate', conversationIdValidators, validate, controller.regenerate);
  router.get('/', listConversationsValidators, validate, controller.list);
  router.get('/search', searchConversationValidators, validate, controller.search);
  router.patch('/:conversationId', renameConversationValidators, validate, controller.rename);
  router.delete('/:conversationId', conversationIdValidators, validate, controller.remove)
  router.patch('/:conversationId/pin', pinConversationValidators, validate, controller.pin);
  router.patch('/:conversationId/tools', conversationToolsValidators, validate, controller.updateTools);
  router.patch('/:conversationId/archive', archiveConversationValidators, validate, controller.archive);
  router.patch('/:conversationId/style', conversationStyleValidators, validate, controller.updateStyle);
  router.get('/:conversationId/messages', conversationIdValidators, validate, controller.listMessages);
  router.patch('/:conversationId/messages/:messageId/feedback', messageFeedbackValidators, validate, controller.rateMessage);
  router.post(
    '/:conversationId/messages/:messageId/translate',
    translateMessageValidators,
    validate,
    controller.translateMessage,
  );
  router.post(
    '/:conversationId/messages/:messageId/branch',
    branchMessageValidators,
    validate,
    controller.branchMessage,
  );
  router.get('/:conversationId', conversationIdValidators, validate, controller.get);

  return router;
}