import { matchedData } from 'express-validator';
import type { RequestHandler } from 'express';
import type { FlashcardAgent, FlashcardDraft } from '../agent/flashcardAgent.js';
import { FlashcardGenerationError, generateFlashcards } from '../agent/flashcardAgent.js';
import { FlashcardDAO, flashcardDAO } from '../DAO/flashcard.dao.js';
import type { FlashcardContent } from '../models/flashcard.model.js';
import type { ReviewRating } from '../utils/reviewSchedule.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/apiResponse.js';

type FlashcardAgentGetter = () => FlashcardAgent;

/** Handles authenticated, owner-scoped flashcard operations. */
export class FlashcardController {
  constructor(
    private readonly getAgent: FlashcardAgentGetter,
    private readonly cards: FlashcardDAO = flashcardDAO,
  ) {}

  /** Generates validated, unsaved drafts from an answer. */
  generate: RequestHandler = async (req, res) => {
    const { answer } = matchedData<{ answer: string }>(req);
    const abortController = new AbortController();
    const onRequestAborted = () => abortController.abort();
    const onResponseClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    req.once('aborted', onRequestAborted);
    res.once('close', onResponseClose);
    if (req.aborted || (res.destroyed && !res.writableEnded)) abortController.abort();

    try {
      const cards: FlashcardDraft[] = await generateFlashcards(
        this.getAgent(),
        answer,
        abortController.signal,
      );
      if (abortController.signal.aborted || res.destroyed) return;
      sendSuccess(res, 200, 'Flashcard drafts generated', { cards });
    } catch (error) {
      if (abortController.signal.aborted || res.destroyed) return;
      if (error instanceof FlashcardGenerationError) {
        throw new AppError(502, 'FLASHCARD_GENERATION_FAILED', error.message);
      }
      throw error;
    } finally {
      req.off('aborted', onRequestAborted);
      res.off('close', onResponseClose);
    }
  };

  /** Persists explicitly submitted cards, subject to the user's card limit. */
  create: RequestHandler = async (req, res) => {
    const { cards: drafts } = matchedData<{ cards: FlashcardContent[] }>(req);
    const cards = await this.cards.createForUser(req.userId!, drafts);
    if (!cards) {
      throw new AppError(409, 'FLASHCARD_LIMIT_REACHED', 'A user may save at most 1,000 flashcards');
    }
    sendSuccess(res, 201, 'Flashcards saved', { cards });
  };

  /** Lists the signed-in user's saved cards. */
  list: RequestHandler = async (req, res) => {
    const cards = await this.cards.listForUser(req.userId!);
    sendSuccess(res, 200, 'Flashcards retrieved', { cards });
  };

  /** Lists due cards using the server's current time. */
  listDue: RequestHandler = async (req, res) => {
    const { limit = 100 } = matchedData<{ limit?: number }>(req);
    const cards = await this.cards.listDueForUser(req.userId!, new Date(), limit);
    sendSuccess(res, 200, 'Due flashcards retrieved', { cards });
  };

  /** Returns an owned card, hiding cards belonging to other users. */
  get: RequestHandler = async (req, res) => {
    const { cardId } = matchedData<{ cardId: string }>(req);
    const card = await this.cards.findByIdForUser(cardId, req.userId!);
    if (!card) throw new AppError(404, 'FLASHCARD_NOT_FOUND', 'Flashcard not found');
    sendSuccess(res, 200, 'Flashcard retrieved', { card });
  };

  /** Edits only the supplied front/back fields of an owned card. */
  update: RequestHandler = async (req, res) => {
    const { cardId, front, back } = matchedData<{
      cardId: string;
      front?: string;
      back?: string;
    }>(req);
    const card = await this.cards.updateForUser(cardId, req.userId!, {
      ...(front === undefined ? {} : { front }),
      ...(back === undefined ? {} : { back }),
    });
    if (!card) throw new AppError(404, 'FLASHCARD_NOT_FOUND', 'Flashcard not found');
    sendSuccess(res, 200, 'Flashcard updated', { card });
  };

  /** Deletes an owned card and releases its quota reservation. */
  delete: RequestHandler = async (req, res) => {
    const { cardId } = matchedData<{ cardId: string }>(req);
    const card = await this.cards.deleteForUser(cardId, req.userId!);
    if (!card) throw new AppError(404, 'FLASHCARD_NOT_FOUND', 'Flashcard not found');
    sendSuccess(res, 200, 'Flashcard deleted', { card });
  };

  /** Applies one rating using server time and optimistic version checking. */
  review: RequestHandler = async (req, res) => {
    const { cardId, rating, version } = matchedData<{
      cardId: string;
      rating: ReviewRating;
      version: number;
    }>(req);
    const result = await this.cards.reviewForUser(cardId, req.userId!, version, rating, new Date());
    if (result.kind === 'not_found') {
      throw new AppError(404, 'FLASHCARD_NOT_FOUND', 'Flashcard not found');
    }
    if (result.kind === 'stale') {
      throw new AppError(409, 'FLASHCARD_VERSION_CONFLICT', 'Flashcard has changed; refresh before reviewing');
    }
    sendSuccess(res, 200, 'Flashcard review recorded', { card: result.card });
  };
}
