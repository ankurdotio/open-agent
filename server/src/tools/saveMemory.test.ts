import { describe, expect, it } from 'vitest';
import { createSaveMemoryTool, MEMORY_PROPOSAL_PREFIX } from './saveMemory.js';

describe('save_memory proposal tool', () => {
  it('proposes a safe fact but does not persist it', async () => {
    const saveMemoryTool = createSaveMemoryTool({ userId: 'user-1', memoryEnabled: true });
    await expect(saveMemoryTool.invoke({ content: 'I prefer TypeScript' })).resolves.toBe(
      `${MEMORY_PROPOSAL_PREFIX}I prefer TypeScript`,
    );
  });

  it('does not propose in a temporary chat', async () => {
    const saveMemoryTool = createSaveMemoryTool({ userId: 'user-1', memoryEnabled: true, isTemporary: true });
    await expect(saveMemoryTool.invoke({ content: 'I prefer TypeScript' })).resolves.toBe(
      'Memory cannot be saved in a temporary chat.',
    );
  });

  it('does not propose while memory is disabled', async () => {
    const saveMemoryTool = createSaveMemoryTool({ userId: 'user-1', memoryEnabled: false });
    await expect(saveMemoryTool.invoke({ content: 'I prefer TypeScript' })).resolves.toBe(
      'Memory is currently turned off in your settings.',
    );
  });

  it('rejects sensitive content before presenting a confirmation button', async () => {
    const saveMemoryTool = createSaveMemoryTool({ userId: 'user-1', memoryEnabled: true });
    await expect(saveMemoryTool.invoke({ content: 'My API key is abc123' })).resolves.toContain(
      'cannot contain passwords, tokens, API keys',
    );
  });
});
