import { Router } from 'express';
import type { FlashcardController } from '../controller/flashcard.controller.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import {
  createFlashcardValidators,
  dueFlashcardValidators,
  editFlashcardValidators,
  flashcardIdValidators,
  generateFlashcardValidators,
  reviewFlashcardValidators,
} from '../validators/flashcard.validators.js';

/** Creates the authenticated flashcard route group. */
export function createFlashcardRouter(controller: FlashcardController): Router {
  const router = Router();
  router.use(requireAuth);

  router.post('/generate', generateFlashcardValidators, validate, controller.generate);
  router.post('/', createFlashcardValidators, validate, controller.create);
  router.get('/due', dueFlashcardValidators, validate, controller.listDue);
  router.get('/', controller.list);
  router.get('/:cardId', flashcardIdValidators, validate, controller.get);
  router.patch('/:cardId', editFlashcardValidators, validate, controller.update);
  router.delete('/:cardId', flashcardIdValidators, validate, controller.delete);
  router.post('/:cardId/review', reviewFlashcardValidators, validate, controller.review);

  return router;
}
