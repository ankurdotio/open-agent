import type { RequestHandler } from 'express';
import { matchedData } from 'express-validator';
import { memoryDAO } from '../DAO/memory.dao.js';
import type { MemoryDAO } from '../DAO/memory.dao.js';
import { messageDAO } from '../DAO/message.dao.js';
import type { MessageDAO } from '../DAO/message.dao.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/apiResponse.js';

/** Handles owner-scoped long-term memories. */
export class MemoryController {
  constructor(
    private readonly memories: MemoryDAO = memoryDAO,
    private readonly messages: MessageDAO = messageDAO,
  ) {}

  /** Persists a memory only after the authenticated user confirms the proposal. */
  saveConfirmed: RequestHandler = async (req, res) => {
    const { content, messageId } = matchedData<{ content: string; messageId: string }>(req);
    const proposal = await this.messages.hasMemoryProposal(req.userId!, messageId, content);
    if (!proposal) throw new AppError(404, 'PROPOSAL_NOT_FOUND', 'Memory proposal not found');

    const result = await this.memories.saveMemoryWithLimit(req.userId!, content);
    if (result.status === 'disabled')
      throw new AppError(409, 'MEMORY_DISABLED', 'Memory is turned off in settings');
    if (result.status === 'duplicate')
      throw new AppError(409, 'MEMORY_DUPLICATE', 'This fact is already saved');
    if (result.status === 'limit_reached')
      throw new AppError(409, 'MEMORY_LIMIT_REACHED', 'Memory limit reached (50 memories max)');
    if (result.status === 'sensitive_content')
      throw new AppError(
        400,
        'SENSITIVE_MEMORY',
        'Memories cannot contain passwords, tokens, API keys, or other secrets',
      );
    if (result.status === 'invalid_content')
      throw new AppError(400, 'INVALID_MEMORY', 'Memory must contain 1–200 characters');

    const message = await this.messages.markMemoryUpdated(req.userId!, messageId);
    if (!message) throw new AppError(404, 'MESSAGE_NOT_FOUND', 'Assistant message not found');
    sendSuccess(res, 201, 'Memory saved', {
      memory: {
        id: result.memory._id.toString(),
        content: result.memory.content,
        createdAt: result.memory.createdAt,
      },
      messageId,
      memoryUpdated: message.memoryUpdated,
    });
  };

  /** Lists the signed-in user's saved memories. */
  list: RequestHandler = async (req, res) => {
    const records = await this.memories.listMemories(req.userId!);
    const memories = records.map((memory) => ({
      id: memory._id.toString(),
      content: memory.content,
      createdAt: memory.createdAt,
    }));
    sendSuccess(res, 200, 'Memories retrieved', { memories });
  };

  /** Deletes a single memory only when it belongs to the signed-in user. */
  deleteOne: RequestHandler = async (req, res) => {
    const { memoryId } = matchedData<{ memoryId: string }>(req);
    const deleted = await this.memories.deleteMemory(req.userId!, memoryId);
    if (!deleted) {
      throw new AppError(404, 'MEMORY_NOT_FOUND', 'Memory not found');
    }
    sendSuccess(res, 200, 'Memory deleted', { memoryId });
  };

  /** Deletes all memories belonging to the signed-in user. */
  deleteAll: RequestHandler = async (req, res) => {
    const deletedCount = await this.memories.deleteAllMemories(req.userId!);
    sendSuccess(res, 200, 'All memories deleted', { deletedCount });
  };

  settings: RequestHandler = async (req, res) => {
    const settings = await this.memories.getSettings(req.userId!);
    sendSuccess(res, 200, 'Memory settings retrieved', { memoryEnabled: settings?.memoryEnabled ?? true });
  };

  updateSettings: RequestHandler = async (req, res) => {
    const { memoryEnabled } = matchedData<{ memoryEnabled: boolean }>(req);
    const settings = await this.memories.setEnabled(req.userId!, memoryEnabled);
    if (!settings) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
    sendSuccess(res, 200, 'Memory settings updated', { memoryEnabled: settings.memoryEnabled });
  };
}
