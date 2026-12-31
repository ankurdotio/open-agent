import { Router } from 'express';
import type { ChatController } from '../controller/chat.controller.js';
import { requireAuth, withWriteReservation } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import {
  branchMessageValidators,
  conversationIdValidators,
  conversationStyleValidators,
  conversationToolsValidators,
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
  // GET /: none.
  // PATCH /:conversationId: param conversationId, body title.
  // PATCH /:conversationId/pin: param conversationId, body pinned.
  // PATCH /:conversationId/tools: param conversationId, body disabledTools.
  // PATCH /:conversationId/style: param conversationId, body style.
  // POST /:conversationId/messages/:messageId/branch: param conversationId and messageId.
  // POST /:conversationId/messages/:messageId/translate: param conversationId and messageId, body language.
  // GET /:conversationId and GET /:conversationId/messages: param conversationId.

  router.use(requireAuth);
  router.post('/', sendMessageValidators, validate, withWriteReservation(controller.sendMessage));
  router.post(
    '/:conversationId/regenerate',
    conversationIdValidators,
    validate,
    withWriteReservation(controller.regenerate),
  );
  router.get('/', controller.list);
  router.get('/search', searchConversationValidators, validate, controller.search);
  router.patch(
    '/:conversationId',
    renameConversationValidators,
    validate,
    withWriteReservation(controller.rename),
  );
  router.patch(
    '/:conversationId/tools',
    conversationToolsValidators,
    validate,
    withWriteReservation(controller.updateTools),
  );
  router.patch(
    '/:conversationId/pin',
    pinConversationValidators,
    validate,
    withWriteReservation(controller.pin),
  );
  router.patch(
    '/:conversationId/style',
    conversationStyleValidators,
    validate,
    withWriteReservation(controller.updateStyle),
  );
  router.get('/:conversationId/messages', conversationIdValidators, validate, controller.listMessages);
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
    withWriteReservation(controller.branchMessage),
  );
  router.get('/:conversationId', conversationIdValidators, validate, controller.get);

  return router;
}
