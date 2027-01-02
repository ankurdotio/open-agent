import { expect, test } from '@playwright/test';
import { CLIENT_URL } from '../test-config.ts';
import {
  expectChatTitle,
  registerFreshUser,
  startChat,
  uniqueTag,
} from './helpers.ts';

test('denies opening another user’s chat by its address', async ({ page, browser }) => {
  const tag = uniqueTag('privacy');
  const prompt = `Private note ${tag}`;
  const reply = `STREAM_PART_ONE STREAM_PART_TWO Reply to: ${prompt}`;
  const title = `E2E ${prompt}`;

  await registerFreshUser(page.request, 'privacy-owner');
  const chatId = await startChat(page, prompt);
  await expect(page.locator('.chat-message-list')).toContainText(reply);
  await expectChatTitle(page, title);

  const otherContext = await browser.newContext();
  try {
    await registerFreshUser(otherContext.request, 'privacy-other');
    const otherPage = await otherContext.newPage();
    const messagesResponse = otherPage.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === `/api/conversation/${chatId}/messages`,
    );

    await otherPage.goto(`${CLIENT_URL}/chats/${chatId}`);
    const response = await messagesResponse;
    expect(response.status()).toBe(404);
    expect(await response.text()).toContain('Conversation not found');

    await expect(otherPage.getByRole('alert')).toHaveText('Conversation not found');
    await expect(otherPage).toHaveURL(new RegExp(`/chats/${chatId}$`));
    await expect(otherPage.locator('article[data-user-message="true"]')).toHaveCount(0);
    const bodyText = await otherPage.locator('body').innerText();
    expect(bodyText).not.toContain(tag);
    expect(bodyText).not.toContain(prompt);
    expect(bodyText).not.toContain(reply);
    expect(bodyText).not.toContain(title);
  } finally {
    await otherContext.close();
  }
});
