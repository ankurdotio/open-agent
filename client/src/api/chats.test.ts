import { afterEach, describe, expect, it, vi } from 'vitest';
import { streamMessage } from './chats.ts';

describe('streamMessage web search mode', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends webSearch only when selected for that message', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('event: done\ndata: {}\n\n'));
    vi.stubGlobal('fetch', fetchMock);

    await streamMessage('Check the latest release', 'chat-1', undefined, undefined, 'default', undefined, undefined, true);
    let body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body).toMatchObject({ content: 'Check the latest release', webSearch: true });

    await streamMessage('Normal question', 'chat-1', undefined, undefined, 'default', undefined, undefined, false);
    body = JSON.parse((fetchMock.mock.calls[1][1] as RequestInit).body as string);
    expect(body).not.toHaveProperty('webSearch');
  });
});
