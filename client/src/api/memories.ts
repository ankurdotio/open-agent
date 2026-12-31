import { request } from './client.ts';

export type Memory = { id: string; content: string; createdAt: string };

export async function getMemorySettings(): Promise<boolean> {
  return (await request<{ memoryEnabled: boolean }>('/memories/settings')).memoryEnabled;
}

export async function setMemoryEnabled(memoryEnabled: boolean): Promise<boolean> {
  return (
    await request<{ memoryEnabled: boolean }>('/memories/settings', {
      method: 'PATCH',
      body: JSON.stringify({ memoryEnabled }),
    })
  ).memoryEnabled;
}

export async function confirmMemorySave(
  content: string,
  messageId: string,
): Promise<{ messageId: string; memoryUpdated: boolean }> {
  return request('/memories', {
    method: 'POST',
    body: JSON.stringify({ content, messageId }),
  });
}

export async function listMemories(): Promise<Memory[]> {
  return (await request<{ memories: Memory[] }>('/memories')).memories;
}

export async function deleteMemory(id: string): Promise<void> {
  await request(`/memories/${id}`, { method: 'DELETE' });
}

export async function deleteAllMemories(): Promise<void> {
  await request('/memories', { method: 'DELETE' });
}
