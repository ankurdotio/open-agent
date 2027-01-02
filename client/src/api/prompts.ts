import { request } from './client.ts';

/** A prompt the user saved for slash-command insertion. */
export type SavedPrompt = {
  id: string;
  name: string;
  text: string;
  createdAt: string;
  updatedAt: string;
};

/** Most saved prompts one user may keep, matching the server limit. */
export const MAX_SAVED_PROMPTS = 50;
/** Longest allowed saved prompt text, matching the server limit. */
export const MAX_PROMPT_TEXT_LENGTH = 2000;
/** A prompt name is 1-30 lowercase letters, digits, or hyphens. */
export const PROMPT_NAME_PATTERN = /^[a-z0-9-]{1,30}$/;

/** Loads the signed-in user's saved prompts. */
export async function listPrompts(): Promise<SavedPrompt[]> {
  return (await request<{ prompts: SavedPrompt[] }>('/prompts')).prompts;
}

/** Creates a saved prompt and returns what the server stored. */
export async function createPrompt(name: string, text: string): Promise<SavedPrompt> {
  return (
    await request<{ prompt: SavedPrompt }>('/prompts', {
      method: 'POST',
      body: JSON.stringify({ name, text }),
    })
  ).prompt;
}

/** Updates a saved prompt and returns what the server stored. */
export async function updatePrompt(id: string, name: string, text: string): Promise<SavedPrompt> {
  return (
    await request<{ prompt: SavedPrompt }>(`/prompts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ name, text }),
    })
  ).prompt;
}

/** Deletes a saved prompt. */
export async function deletePrompt(id: string): Promise<void> {
  await request<{ id: string }>(`/prompts/${id}`, { method: 'DELETE' });
}
