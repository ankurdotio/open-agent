import { request } from './client.ts';

/** The user's saved custom instructions; empty strings mean "not set". */
export type CustomInstructions = { about: string; style: string };

/** Longest allowed text for each field, matching the server's limit. */
export const MAX_INSTRUCTIONS_LENGTH = 1500;

/** Loads the signed-in user's custom instructions. */
export async function getInstructions(): Promise<CustomInstructions> {
  return (await request<{ instructions: CustomInstructions }>('/auth/me/instructions')).instructions;
}

/** Saves the signed-in user's custom instructions and returns what the server stored. */
export async function saveInstructions(instructions: CustomInstructions): Promise<CustomInstructions> {
  return (await request<{ instructions: CustomInstructions }>('/auth/me/instructions', {
    method: 'PUT',
    body: JSON.stringify(instructions),
  })).instructions;
}
