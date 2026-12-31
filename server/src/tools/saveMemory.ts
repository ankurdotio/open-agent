import { tool } from 'langchain';
import { z } from 'zod';
import { containsSensitiveMemoryContent, sanitizeMemoryContent } from '../DAO/memory.dao.js';

export const MEMORY_PROPOSAL_PREFIX = 'MEMORY_PROPOSAL:';

export interface SaveMemoryContext {
  userId: string;
  memoryEnabled: boolean;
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

      const proposedContent = sanitizeMemoryContent(content);
      if (!proposedContent || proposedContent.length > 200) {
        return 'This fact cannot be saved because memories must be 1–200 characters.';
      }
      if (containsSensitiveMemoryContent(proposedContent)) {
        return 'This fact cannot be saved because memories cannot contain passwords, tokens, API keys, or other secrets.';
      }

      return `${MEMORY_PROPOSAL_PREFIX}${proposedContent}`;
    },
    {
      name: 'save_memory',
      description:
        'Proposes a short personal fact for the user to review. Call only when the user clearly asks to remember or save a fact; never claim it was saved because the user must confirm it in the interface.',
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
const saveMemory = createSaveMemoryTool({ userId: '', memoryEnabled: false });
export default saveMemory;
