import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, request, requestStream, setAccessToken, setUnauthorizedHandler } from './client.ts';

const success = <T>(data: T, status = 200) =>
  new Response(JSON.stringify({ success: true, message: 'ok', data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const failure = (status: number) =>
  new Response(JSON.stringify({ success: false, message: 'Unauthorized', error: { code: 'INVALID_TOKEN', details: [] } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('API client refresh handling', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    setAccessToken(null);
    setUnauthorizedHandler(() => undefined);
  });

  it('refreshes and retries after a 401', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(failure(401))
      .mockResolvedValueOnce(success({ accessToken: 'fresh' }))
      .mockResolvedValueOnce(success({ chats: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(request<{ chats: unknown[] }>('/chats')).resolves.toEqual({ chats: [] });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const retryHeaders = fetchMock.mock.calls[2]?.[1]?.headers as Headers;
    expect(retryHeaders.get('Authorization')).toBe('Bearer fresh');
  });

  it('shares one refresh request between parallel 401 responses', async () => {
    let resolveRefresh!: (response: Response) => void;
    let chatCalls = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input) === '/api/auth/refresh') {
        return new Promise<Response>((resolve) => { resolveRefresh = resolve; });
      }
      if (String(input) === '/api/chats' && chatCalls++ < 2) return Promise.resolve(failure(401));
      return Promise.resolve(success({ chats: [] }));
    });
    vi.stubGlobal('fetch', fetchMock);

    const first = request('/chats');
    const second = request('/chats');
    await vi.waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/refresh'))).toHaveLength(1));
    resolveRefresh(success({ accessToken: 'shared' }));
    await expect(Promise.all([first, second])).resolves.toEqual([{ chats: [] }, { chats: [] }]);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('clears auth and reports failure when refresh is rejected', async () => {
    const signedOut = vi.fn();
    setUnauthorizedHandler(signedOut);
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(failure(401))
      .mockResolvedValueOnce(failure(401)));

    await expect(request('/chats')).rejects.toMatchObject({ status: 401 });
    expect(signedOut).toHaveBeenCalledOnce();
  });

  it('clears auth when the retry after refresh also returns 401', async () => {
    const signedOut = vi.fn();
    setUnauthorizedHandler(signedOut);
    setAccessToken('expired');

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(failure(401))
      .mockResolvedValueOnce(success({ accessToken: 'fresh' }))
      .mockResolvedValueOnce(failure(401))
      .mockResolvedValueOnce(success({ chats: [] }));

    vi.stubGlobal('fetch', fetchMock);

    await expect(request('/chats')).rejects.toMatchObject({ status: 401 });
    expect(signedOut).toHaveBeenCalledOnce();

    await expect(request('/chats')).resolves.toEqual({ chats: [] });

    const nextRequestHeaders = fetchMock.mock.calls[3]?.[1]?.headers as Headers;
    expect(nextRequestHeaders.get('Authorization')).toBeNull();
  });
});

describe('API client non-JSON error handling', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    setAccessToken(null);
    setUnauthorizedHandler(() => undefined);
  });

  it('throws ApiError with status for HTML 502 in request()', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(
      new Response('<html>Bad Gateway</html>', {
        status: 502,
        statusText: 'Bad Gateway',
        headers: { 'Content-Type': 'text/html' },
      }),
    ));

    await expect(request('/chats')).rejects.toMatchObject({
      name: 'ApiError',
      status: 502,
      message: 'Bad Gateway',
    });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  });

  it('throws ApiError with fallback message for empty 500 in request()', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(
      new Response(null, { status: 500 }),
    ));

    await expect(request('/chats')).rejects.toMatchObject({
      name: 'ApiError',
      status: 500,
      message: 'Request failed',
    });
  });

  it('throws ApiError for invalid JSON on 200 OK in request()', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(
      new Response('not-json', {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      }),
    ));

    const error = await request('/chats').catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 200,
      message: 'Invalid server response',
    });
  });

  it('preserves message and details for JSON error envelopes in request()', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({
        success: false,
        message: 'Validation failed',
        error: { code: 'BAD_REQUEST', details: [{ field: 'content', message: 'Required' }] },
      }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }),
    ));

    await expect(request('/chats')).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      message: 'Validation failed',
      errors: [{ field: 'content', message: 'Required' }],
    });
  });

  it('throws ApiError for HTML 502 on initial requestStream() response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(
      new Response('<html>Bad Gateway</html>', {
        status: 502,
        statusText: 'Bad Gateway',
        headers: { 'Content-Type': 'text/html' },
      }),
    ));

    await expect(requestStream('/conversation', { method: 'POST', body: JSON.stringify({ content: 'hi' }) }))
      .rejects.toMatchObject({
        name: 'ApiError',
        status: 502,
        message: 'Bad Gateway',
      });
  });

  it('throws ApiError for empty 500 on initial requestStream() response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(
      new Response(null, { status: 500 }),
    ));

    await expect(requestStream('/conversation', { method: 'POST', body: JSON.stringify({ content: 'hi' }) }))
      .rejects.toMatchObject({
        name: 'ApiError',
        status: 500,
        message: 'Request failed',
      });
  });

  it('throws ApiError for HTML 502 on retried requestStream() response after 401', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(failure(401))
      .mockResolvedValueOnce(success({ accessToken: 'fresh' }))
      .mockResolvedValueOnce(new Response('<html>Bad Gateway</html>', {
        status: 502,
        statusText: 'Bad Gateway',
        headers: { 'Content-Type': 'text/html' },
      })));

    await expect(requestStream('/conversation', { method: 'POST', body: JSON.stringify({ content: 'hi' }) }))
      .rejects.toMatchObject({
        name: 'ApiError',
        status: 502,
        message: 'Bad Gateway',
      });
  });

  it('throws ApiError for empty 500 on retried requestStream() response after 401', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(failure(401))
      .mockResolvedValueOnce(success({ accessToken: 'fresh' }))
      .mockResolvedValueOnce(new Response(null, { status: 500 })));

    await expect(requestStream('/conversation', { method: 'POST', body: JSON.stringify({ content: 'hi' }) }))
      .rejects.toMatchObject({
        name: 'ApiError',
        status: 500,
        message: 'Request failed',
      });
  });
});
