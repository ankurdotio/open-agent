import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_MEMORIES_PER_USER, memoryDAO } from '../DAO/memory.dao.js';
import { createSaveMemoryTool } from './saveMemory.js';

vi.mock('../DAO/memory.dao.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../DAO/memory.dao.js')>();
  return {
    ...actual,
    memoryDAO: {
      saveMemoryWithLimit: vi.fn(),
    },
  };
});

describe('save_memory tool', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not save memory in a temporary chat', async () => {
    const saveMemoryTool = createSaveMemoryTool({
      userId: 'user-1',
      memoryEnabled: true,
      explicitlyRequested: true,
      isTemporary: true,
    });

    const result = await saveMemoryTool.invoke({ content: 'Uses TypeScript' });

    expect(result).toBe('Memory cannot be saved in a temporary chat.');
    expect(memoryDAO.saveMemoryWithLimit).not.toHaveBeenCalled();
  });

  it('does not save memory when memoryEnabled is false', async () => {
    const saveMemoryTool = createSaveMemoryTool({
      userId: 'user-1',
      memoryEnabled: false,
      explicitlyRequested: true,
    });

    const result = await saveMemoryTool.invoke({ content: 'Uses TypeScript' });

    expect(result).toBe('Memory is currently turned off in your settings.');
    expect(memoryDAO.saveMemoryWithLimit).not.toHaveBeenCalled();
  });

  it('returns a duplicate message when memory already exists', async () => {
    vi.mocked(memoryDAO.saveMemoryWithLimit).mockResolvedValue({
      status: 'duplicate',
    });

    const saveMemoryTool = createSaveMemoryTool({
      userId: 'user-1',
      memoryEnabled: true,
      explicitlyRequested: true,
    });

    const result = await saveMemoryTool.invoke({ content: 'Uses TypeScript' });

    expect(result).toBe('This fact is already saved in memory.');
    expect(memoryDAO.saveMemoryWithLimit).toHaveBeenCalledWith('user-1', 'Uses TypeScript');
  });

  it('returns a limit message when user reaches max memories', async () => {
    vi.mocked(memoryDAO.saveMemoryWithLimit).mockResolvedValue({
      status: 'limit_reached',
    });

    const saveMemoryTool = createSaveMemoryTool({
      userId: 'user-1',
      memoryEnabled: true,
      explicitlyRequested: true,
    });

    const result = await saveMemoryTool.invoke({ content: 'Uses TypeScript' });

    expect(result).toContain(`${MAX_MEMORIES_PER_USER}`);
    expect(memoryDAO.saveMemoryWithLimit).toHaveBeenCalledWith('user-1', 'Uses TypeScript');
  });

  it('saves memory and returns confirmation text', async () => {
    vi.mocked(memoryDAO.saveMemoryWithLimit).mockResolvedValue({
      status: 'saved',
      memory: {
        _id: 'mem-1' as never,
        userId: 'user-1' as never,
        content: 'Uses TypeScript',
      },
    });

    const saveMemoryTool = createSaveMemoryTool({
      userId: 'user-1',
      memoryEnabled: true,
      explicitlyRequested: true,
    });

    const result = await saveMemoryTool.invoke({ content: '  Uses TypeScript  ' });

    expect(result).toBe('Saved to memory: "Uses TypeScript"');
    expect(memoryDAO.saveMemoryWithLimit).toHaveBeenCalledWith('user-1', 'Uses TypeScript');
  });
});
