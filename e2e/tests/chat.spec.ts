import { expect, test } from '@playwright/test';
import {
  chatIdFromUrl,
  chatsNav,
  expectChatTitle,
  registerFreshUser,
  sendMessage,
  startChat,
  uniqueTag,
} from './helpers.ts';

test.beforeEach(async ({ page }) => {
  await registerFreshUser(page.request, 'chat');
});

test('streams the first reply and restores it after reload', async ({ page }) => {
  const tag = uniqueTag('stream');
  const prompt = `Tell me about ${tag}`;
  const title = `E2E ${prompt}`;
  const fullReply = `STREAM_PART_ONE STREAM_PART_TWO Reply to: ${prompt}`;

  await page.goto('/chats');
  await sendMessage(page, prompt);
  await expect(page).toHaveURL(/\/chats\/[a-f0-9]{24}$/);

  const transcript = page.locator('.chat-message-list');
  await expect(transcript).toContainText('STREAM_PART_ONE');
  await expect(page.getByRole('button', { name: 'Stop generating' })).toBeVisible();
  await expect(transcript).toContainText(fullReply);
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();
  await expectChatTitle(page, title);

  const chatUrl = page.url();
  await page.reload();
  await expect(page).toHaveURL(chatUrl);
  await expect(page.locator('.chat-message-list')).toContainText(fullReply);
  await expect(
    page.locator('article[data-user-message="true"]').filter({ hasText: prompt }),
  ).toHaveCount(1);
  await expectChatTitle(page, title);
});

test('renders a reply that uses a tool', async ({ page }) => {
  const tag = uniqueTag('tool');
  const prompt = `[e2e-tool] Calculate ${tag}`;
  const title = `E2E Calculate ${tag}`;

  await page.goto('/chats');
  await sendMessage(page, prompt);
  await expect(page).toHaveURL(/\/chats\/[a-f0-9]{24}$/);
  await expect(page.locator('.chat-message-list')).toContainText(
    'The calculator result is 42.',
  );

  const usedTool = page.getByRole('button', { name: 'Used 1 tool' });
  await expect(usedTool).toBeVisible();
  await usedTool.click();
  await expect(page.getByText('Calculator', { exact: true })).toBeVisible();
  await expect(page.getByText('expression: 6 * 7', { exact: true })).toBeVisible();
  await expectChatTitle(page, title);

  const chatUrl = page.url();
  await page.reload();
  await expect(page).toHaveURL(chatUrl);
  await expect(page.locator('.chat-message-list')).toContainText(
    'The calculator result is 42.',
  );
  const reloadedTool = page.getByRole('button', { name: 'Used 1 tool' });
  await expect(reloadedTool).toBeVisible();
  await reloadedTool.click();
  await expect(page.getByText('expression: 6 * 7', { exact: true })).toBeVisible();
  await expectChatTitle(page, title);
});

test('opens an older chat from the sidebar after reload', async ({ page }) => {
  const olderTag = uniqueTag('older');
  const olderPrompt = `Older chat ${olderTag}`;
  const olderTitle = `E2E ${olderPrompt}`;
  const olderReply = `STREAM_PART_ONE STREAM_PART_TWO Reply to: ${olderPrompt}`;

  const olderId = await startChat(page, olderPrompt);
  await expect(page.locator('.chat-message-list')).toContainText(olderReply);
  await expectChatTitle(page, olderTitle);

  const newerTag = uniqueTag('newer');
  const newerPrompt = `Newer chat ${newerTag}`;
  const newerTitle = `E2E ${newerPrompt}`;

  await page.getByRole('button', { name: 'New chat' }).click();
  await expect(page).toHaveURL(/\/chats$/);
  await sendMessage(page, newerPrompt);
  await expect(page).toHaveURL(/\/chats\/[a-f0-9]{24}$/);
  const newerId = chatIdFromUrl(page);
  expect(newerId).not.toBe(olderId);
  await expect(page.locator('.chat-message-list')).toContainText(`Reply to: ${newerPrompt}`);
  await expectChatTitle(page, newerTitle);

  await page.reload();
  await expect(page.locator('.chat-message-list')).toContainText(`Reply to: ${newerPrompt}`);
  const olderLink = chatsNav(page).getByRole('link', { name: olderTitle, exact: true });
  await expect(olderLink).toBeVisible();
  await olderLink.click();
  await expect(page).toHaveURL(new RegExp(`/chats/${olderId}$`));
  await expect(page.locator('.chat-message-list')).toContainText(olderReply);
  await expectChatTitle(page, olderTitle);
});

test('renames a chat and keeps the new title after reload', async ({ page }) => {
  const tag = uniqueTag('rename');
  const prompt = `Rename source ${tag}`;
  const oldTitle = `E2E ${prompt}`;
  const newTitle = `Renamed chat ${tag}`;

  const chatId = await startChat(page, prompt);
  await expect(page.locator('.chat-message-list')).toContainText(`Reply to: ${prompt}`);
  await expectChatTitle(page, oldTitle);

  const link = chatsNav(page).getByRole('link', { name: oldTitle, exact: true });
  await link.hover();
  const renameButton = page.getByRole('button', { name: `Rename ${oldTitle}`, exact: true });
  await expect(renameButton).toBeVisible();
  await renameButton.click();

  const titleInput = page.getByLabel('Chat title', { exact: true });
  await expect(titleInput).toHaveValue(oldTitle);
  await titleInput.fill(newTitle);
  await page.getByRole('button', { name: 'Save', exact: true }).click();

  await expect(chatsNav(page).getByRole('link', { name: newTitle, exact: true })).toBeVisible();
  await expect(chatsNav(page).getByRole('link', { name: oldTitle, exact: true })).toHaveCount(0);
  await expect(page).toHaveTitle(`${newTitle} · QuietChat`);

  await page.reload();
  await expect(page).toHaveURL(new RegExp(`/chats/${chatId}$`));
  await expect(chatsNav(page).getByRole('link', { name: newTitle, exact: true })).toBeVisible();
  await expect(page).toHaveTitle(`${newTitle} · QuietChat`);
});

test('shows a clear error when a reply fails', async ({ page }) => {
  const tag = uniqueTag('fail');
  const firstPrompt = `Start chat ${tag}`;
  const failedPrompt = `[e2e-fail] Please fail ${tag}`;

  await page.goto('/chats');
  await sendMessage(page, firstPrompt);
  await expect(page).toHaveURL(/\/chats\/[a-f0-9]{24}$/);
  await expect(page.locator('.chat-message-list')).toContainText(`Reply to: ${firstPrompt}`);
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();

  await sendMessage(page, failedPrompt);
  await expect(page.getByRole('alert')).toHaveText(
    "The assistant couldn't reply. Please try again.",
  );
  await expect(
    page.locator('article[data-user-message="true"]').filter({ hasText: failedPrompt }),
  ).toBeVisible();
  await expect(page.locator('.chat-message-list article')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stop generating' })).toHaveCount(0);
});
