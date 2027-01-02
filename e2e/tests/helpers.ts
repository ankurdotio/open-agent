import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { SERVER_URL } from '../test-config.ts';

export type E2eUser = {
  name: string;
  email: string;
  password: string;
};

export function uniqueTag(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

export function chatIdFromUrl(page: Page): string {
  const pathname = new URL(page.url()).pathname;
  return pathname.split('/').filter(Boolean).at(-1) ?? '';
}

export function chatsNav(page: Page) {
  return page.getByRole('navigation', { name: 'Chats' });
}

export async function registerFreshUser(
  request: APIRequestContext,
  prefix: string,
): Promise<E2eUser> {
  const tag = uniqueTag(prefix);
  const user: E2eUser = {
    name: `E2E ${prefix} ${tag}`,
    email: `${tag}@example.com`,
    password: 'E2e-password-123',
  };
  const response = await request.post(`${SERVER_URL}/api/auth/register`, { data: user });
  expect(response.status(), await response.text()).toBe(201);
  return user;
}

export async function sendMessage(page: Page, text: string): Promise<void> {
  const input = page.getByLabel('Message', { exact: true });
  await expect(input).toBeVisible();
  await input.fill(text);
  await page.getByRole('button', { name: 'Send message' }).click();
}

export async function startChat(page: Page, prompt: string): Promise<string> {
  await page.goto('/chats');
  await sendMessage(page, prompt);
  await expect(page).toHaveURL(/\/chats\/[a-f0-9]{24}$/);
  return chatIdFromUrl(page);
}

export async function expectChatTitle(page: Page, title: string): Promise<void> {
  await expect(page).toHaveTitle(`${title} · QuietChat`);
  await expect(chatsNav(page).getByRole('link', { name: title, exact: true })).toBeVisible();
}
