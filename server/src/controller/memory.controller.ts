import type { RequestHandler } from 'express';
import { matchedData } from 'express-validator';
import { memoryDAO } from '../DAO/memory.dao.js';
import type { MemoryDAO } from '../DAO/memory.dao.js';
import { AppError } from '../utils/AppError.js';
import { sendSuccess } from '../utils/apiResponse.js';

/** Handles owner-scoped long-term memories. */
export class MemoryController {
  constructor(private readonly memories: MemoryDAO = memoryDAO) {}

  /** Lists the signed-in user's saved memories. */
  list: RequestHandler = async (req, res) => {
    const records = await this.memories.listMemories(req.userId!);
    const memories = records.map((memory) => ({
      id: memory._id.toString(), content: memory.content, createdAt: memory.createdAt,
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
