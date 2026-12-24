import { tool } from 'langchain';
import { z } from 'zod';
import { MAX_MEMORIES_PER_USER, memoryDAO } from '../DAO/memory.dao.js';

export interface SaveMemoryContext {
  userId: string;
  memoryEnabled: boolean;
  explicitlyRequested: boolean;
  isTemporary?: boolean;
}

export function createSaveMemoryTool(context: SaveMemoryContext) {
  return tool(
    async ({ content }) => {
      if (context.isTemporary) {
        return 'Memory cannot be saved in a temporary chat.';
      }

      if (!context.memoryEnabled) {
        return 'Memory is currently turned off in your settings.';
      }

      if (!context.explicitlyRequested) {
        return 'Only save a fact after the user explicitly asks to remember or save it.';
      }

      const result = await memoryDAO.saveMemoryWithLimit(context.userId, content);

      if (result.status === 'disabled') {
        return 'Memory is currently turned off in your settings.';
      }

      if (result.status === 'duplicate') {
        return 'This fact is already saved in memory.';
      }

      if (result.status === 'limit_reached') {
        return `Memory limit reached (${MAX_MEMORIES_PER_USER} memories max). Delete an existing memory to save a new one.`;
      }

      return `Saved to memory: "${result.memory.content}"`;
    },
    {
      name: 'save_memory',
      description:
        'Saves a short, explicit fact or preference about the user to long-term memory. Only call this when the user explicitly asks you to remember something.',
      schema: z.object({
        content: z
          .string()
          .trim()
          .min(1, 'Memory cannot be empty.')
          .max(200, 'Memory must be 200 characters or fewer.')
          .describe(
            'A single concise fact or preference to remember about the user. Example: "I prefer TypeScript."',
          ),
      }),
    },
  );
}

/** Registry placeholder; the agent replaces this with a request-scoped tool. */
const saveMemory = createSaveMemoryTool({ userId: '', memoryEnabled: false, explicitlyRequested: false });
export default saveMemory;
