import type { RequestHandler } from 'express';
import { matchedData } from 'express-validator';
import { promptDAO } from '../DAO/prompt.dao.js';
import type { PromptDAO } from '../DAO/prompt.dao.js';
import { MAX_SAVED_PROMPTS } from '../models/prompt.model.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/apiResponse.js';

interface PromptInput {
  name: string;
  text: string;
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 11000
  );
}

function nameTakenError(): AppError {
  return new AppError(409, 'PROMPT_NAME_TAKEN', 'You already have a saved prompt with this name', [
    { field: 'name', message: 'You already have a saved prompt with this name' },
  ]);
}

/** Manages the signed-in user's saved slash-command prompts. */
export class PromptController {
  constructor(private readonly prompts: PromptDAO = promptDAO) {}

  /** Lists the signed-in user's saved prompts. */
  list: RequestHandler = async (req, res) => {
    const prompts = await this.prompts.listByUser(req.userId!);
    sendSuccess(res, 200, 'Saved prompts retrieved', { prompts });
  };

  /** Creates a saved prompt, enforcing the per-user limit and unique name. */
  create: RequestHandler = async (req, res) => {
    const { name, text } = matchedData<PromptInput>(req);
    let prompt;
    try {
      // The DAO claims one of the user's 50 seats atomically, so concurrent
      // creates at 49 prompts cannot both succeed and reach 51.
      prompt = await this.prompts.createWithinLimit(req.userId!, name, text);
    } catch (error) {
      if (isDuplicateKeyError(error)) throw nameTakenError();
      throw error;
    }
    if (!prompt) {
      throw new AppError(
        409,
        'PROMPT_LIMIT_REACHED',
        `You can save at most ${MAX_SAVED_PROMPTS} prompts. Delete one before adding another.`,
      );
    }
    sendSuccess(res, 201, 'Saved prompt created', { prompt });
  };

  /** Updates a saved prompt, returning 404 for another user's prompt. */
  update: RequestHandler = async (req, res) => {
    const { promptId, name, text } = matchedData<PromptInput & { promptId: string }>(req);
    let prompt;
    try {
      prompt = await this.prompts.updateForUser(promptId, req.userId!, name, text);
    } catch (error) {
      if (isDuplicateKeyError(error)) throw nameTakenError();
      throw error;
    }
    if (!prompt) throw new AppError(404, 'PROMPT_NOT_FOUND', 'Saved prompt not found');
    sendSuccess(res, 200, 'Saved prompt updated', { prompt });
  };

  /** Deletes a saved prompt, returning 404 for another user's prompt. */
  remove: RequestHandler = async (req, res) => {
    const { promptId } = matchedData<{ promptId: string }>(req);
    const prompt = await this.prompts.deleteForUser(promptId, req.userId!);
    if (!prompt) throw new AppError(404, 'PROMPT_NOT_FOUND', 'Saved prompt not found');
    sendSuccess(res, 200, 'Saved prompt deleted', { id: promptId });
  };
}
