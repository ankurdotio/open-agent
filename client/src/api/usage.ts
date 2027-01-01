import { request } from './client.ts';

export type DailyUsage = {
  limit: number | null;
  used: number;
  resetAt: string;
};

/** Retrieves how many messages the user has used today. */
export async function getTodayUsage(): Promise<DailyUsage> {
  return request<DailyUsage>('/usage/today');
}