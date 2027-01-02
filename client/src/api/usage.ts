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

export type DailyUsageSummary = {
  date: string;
  messagesSent: number;
  answers: number;
  inputTokens: number;
  outputTokens: number;
};

export type TopUsageTool = {
  name: string;
  count: number;
};

export type UsageSummary = {
  messagesSent: number;
  answers: number;
  inputTokens: number;
  outputTokens: number;
  hasEstimatedTokens: boolean;
  daily: DailyUsageSummary[];
  topTools: TopUsageTool[];
};

/** Retrieves historical usage statistics for the requested period. */
export async function getUsageSummary(
  days: 7 | 30 = 7,
): Promise<UsageSummary> {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const params = new URLSearchParams({
    days: String(days),
    timezone,
  });

  return request<UsageSummary>(`/usage?${params.toString()}`);
}
