import { beforeEach, describe, expect, it, vi } from 'vitest';
import { streamMessage } from './chats.ts';
import {
  ApiError,
  exportUserData,
  request,
  requestStream,
  setAccessToken,
  setUnauthorizedHandler,
} from './client.ts';

const success = <T>(data: T, status = 200) =>
  new Response(JSON.stringify({ success: true, message: 'ok', data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const failure = (status: number) =>
  new Response(
    JSON.stringify({
      success: false,
      message: 'Unauthorized',
      error: { code: 'INVALID_TOKEN', details: [] },
    }),
    {
      status,
      headers: { 'Content-Type': 'application/json' },
    },
  );

describe('API client refresh handling', () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
    setAccessToken(null);
    setUnauthorizedHandler(() => undefined);
  });

  it('refreshes and retries after a 401', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(failure(401))
      .mockResolvedValueOnce(success({ accessToken: 'fresh' }))
      .mockResolvedValueOnce(success({ chats: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(request<{ chats: unknown[] }>('/chats')).resolves.toEqual({ chats: [] });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const retryHeaders = fetchMock.mock.calls[2]?.[1]?.headers as Headers;
    expect(retryHeaders.get('Authorization')).toBe('Bearer fresh');
  });

  it('refreshes and retries signed-in profile requests under /auth/me/', async () => {
    const saved = { instructions: { about: 'I study CS.', style: '' } };
    setAccessToken('expired');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(failure(401))
      .mockResolvedValueOnce(success({ accessToken: 'fresh' }))
      .mockResolvedValueOnce(success(saved));
    vi.stubGlobal('fetch', fetchMock);

    await expect(request('/auth/me/instructions')).resolves.toEqual(saved);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      '/api/auth/me/instructions',
      '/api/auth/refresh',
      '/api/auth/me/instructions',
    ]);
    const retryHeaders = fetchMock.mock.calls[2]?.[1]?.headers as Headers;
    expect(retryHeaders.get('Authorization')).toBe('Bearer fresh');
  });

  it('does not refresh after a failed login', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(failure(401));
    vi.stubGlobal('fetch', fetchMock);

    await expect(request('/auth/login', { method: 'POST' })).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('shares one refresh request between parallel 401 responses', async () => {
    let resolveRefresh!: (response: Response) => void;
    let chatCalls = 0;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      if (String(input) === '/api/auth/refresh') {
        return new Promise<Response>((resolve) => {
          resolveRefresh = resolve;
        });

        it('sends a stored access token and JSON Accept header to Google reauthentication', async () => {
          setAccessToken('expired');
          const fetchMock = vi.fn().mockResolvedValueOnce(
            success({ authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=test' }),
          );
          vi.stubGlobal('fetch', fetchMock);

          await expect(
            request<{ authorizationUrl: string }>('/auth/google/reauth', {
              headers: { Accept: 'application/json' },
            }),
          ).resolves.toEqual({
            authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=test',
          });

          const headers = fetchMock.mock.calls[0]?.[1]?.headers as Headers;
          expect(headers.get('Authorization')).toBe('Bearer expired');
          expect(headers.get('Accept')).toBe('application/json');
        });
      }
      if (String(input) === '/api/chats' && chatCalls++ < 2) return Promise.resolve(failure(401));
      return Promise.resolve(success({ chats: [] }));
    });
    vi.stubGlobal('fetch', fetchMock);

    const first = request('/chats');
    const second = request('/chats');
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/refresh'))).toHaveLength(1),
    );
    resolveRefresh(success({ accessToken: 'shared' }));
    await expect(Promise.all([first, second])).resolves.toEqual([{ chats: [] }, { chats: [] }]);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/auth/refresh'))).toHaveLength(1);
  });

  it('clears auth and reports failure when refresh is rejected', async () => {
    const signedOut = vi.fn();
    setUnauthorizedHandler(signedOut);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(failure(401)).mockResolvedValueOnce(failure(401)));

    await expect(request('/chats')).rejects.toMatchObject({ status: 401 });
    expect(signedOut).toHaveBeenCalledOnce();
  });

  it('clears auth when the retry after refresh also returns 401', async () => {
    const signedOut = vi.fn();
    setUnauthorizedHandler(signedOut);
    setAccessToken('expired');

    const fetchMock = vi
      .fn()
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

  it('passes AbortSignal through streamMessage including on 401 retry', async () => {
    setAccessToken('expired');
    const controller = new AbortController();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(failure(401))
      .mockResolvedValueOnce(success({ accessToken: 'fresh' }))
      .mockResolvedValueOnce(new Response('', { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetchMock);

    await streamMessage('Hello', 'chat-1', undefined, undefined, undefined, controller.signal);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBe(controller.signal);
    expect(fetchMock.mock.calls[2]?.[1]?.signal).toBe(controller.signal);
  });

  it('throws ApiError instead of SyntaxError for non-JSON responses in request()', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn()
        .mockResolvedValueOnce(
          new Response('Bad Gateway', {
            status: 502,
            statusText: 'Bad Gateway',
            headers: { 'Content-Type': 'text/html' },
          }),
        )
        .mockResolvedValueOnce(new Response('', { status: 500 }))
        .mockResolvedValueOnce(
          new Response('<html>not json</html>', {
            status: 200,
            statusText: 'OK',
            headers: { 'Content-Type': 'text/html' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              success: false,
              message: 'Validation failed',
              error: {
                code: 'VALIDATION_ERROR',
                details: [{ field: 'content', message: 'Required' }],
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          ),
        ),
    );

    await expect(request('/conversation')).rejects.toMatchObject({
      name: 'ApiError',
      status: 502,
      message: 'Bad Gateway',
    });

    await expect(request('/conversation')).rejects.toMatchObject({
      name: 'ApiError',
      status: 500,
      message: 'Request failed',
    });

    await expect(request('/conversation')).rejects.toMatchObject({
      name: 'ApiError',
      status: 200,
      message: 'Request failed',
    });

    await expect(request('/conversation')).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      message: 'Validation failed',
      errors: [{ field: 'content', message: 'Required' }],
    });
  });

  it('throws ApiError instead of SyntaxError for non-JSON responses in requestStream()', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn()
        .mockResolvedValueOnce(
          new Response('Bad Gateway', {
            status: 502,
            statusText: 'Bad Gateway',
            headers: { 'Content-Type': 'text/html' },
          }),
        )
        .mockResolvedValueOnce(failure(401))
        .mockResolvedValueOnce(success({ accessToken: 'fresh' }))
        .mockResolvedValueOnce(
          new Response('Bad Gateway', {
            status: 502,
            statusText: 'Bad Gateway',
            headers: { 'Content-Type': 'text/html' },
          }),
        ),
    );

    await expect(
      requestStream('/conversation', { method: 'POST', body: JSON.stringify({ content: 'hi' }) }),
    ).rejects.toBeInstanceOf(ApiError);

    await expect(
      requestStream('/conversation', { method: 'POST', body: JSON.stringify({ content: 'hi' }) }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 502,
      message: 'Bad Gateway',
    });
  });

  it('falls back to ApiError when error envelope is missing error or has malformed details in request()', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ success: false, message: 'unavailable' }), {
            status: 502,
            statusText: 'Bad Gateway',
            headers: { 'Content-Type': 'application/json' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              success: false,
              message: 'Validation failed',
              error: { code: 'VALIDATION_ERROR', details: 'not-an-array' },
            }),
            {
              status: 400,
              statusText: 'Bad Request',
              headers: { 'Content-Type': 'application/json' },
            },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              success: false,
              message: 'Validation failed',
              error: { code: 'VALIDATION_ERROR', details: [{ message: 123 }] },
            }),
            {
              status: 422,
              statusText: 'Unprocessable Entity',
              headers: { 'Content-Type': 'application/json' },
            },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              success: false,
              message: '   ',
              error: { code: 'BAD_REQUEST', details: [] },
            }),
            {
              status: 400,
              statusText: 'Bad Request',
              headers: { 'Content-Type': 'application/json' },
            },
          ),
        ),
    );

    await expect(request('/conversation')).rejects.toMatchObject({
      name: 'ApiError',
      status: 502,
      message: 'Bad Gateway',
      errors: [],
    });

    await expect(request('/conversation')).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      message: 'Bad Request',
      errors: [],
    });

    await expect(request('/conversation')).rejects.toMatchObject({
      name: 'ApiError',
      status: 422,
      message: 'Unprocessable Entity',
      errors: [],
    });

    await expect(request('/conversation')).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      message: 'Bad Request',
      errors: [],
    });
  });

  it('falls back to ApiError when error envelope is missing error or has malformed details in requestStream()', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ success: false, message: 'unavailable' }), {
            status: 502,
            statusText: 'Bad Gateway',
            headers: { 'Content-Type': 'application/json' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              success: false,
              message: 'Validation failed',
              error: { code: 'VALIDATION_ERROR', details: [{ message: 123 }] },
            }),
            {
              status: 400,
              statusText: 'Bad Request',
              headers: { 'Content-Type': 'application/json' },
            },
          ),
        )
        .mockResolvedValueOnce(failure(401))
        .mockResolvedValueOnce(success({ accessToken: 'fresh' }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ success: false, message: 'unavailable' }), {
            status: 502,
            statusText: 'Bad Gateway',
            headers: { 'Content-Type': 'application/json' },
          }),
        )
        .mockResolvedValueOnce(failure(401))
        .mockResolvedValueOnce(success({ accessToken: 'fresh' }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              success: false,
              message: 'Validation failed',
              error: { code: 'VALIDATION_ERROR', details: 'not-an-array' },
            }),
            {
              status: 500,
              headers: { 'Content-Type': 'application/json' },
            },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              success: false,
              error: { code: 'BAD_REQUEST', details: [] },
            }),
            {
              status: 400,
              statusText: 'Bad Request',
              headers: { 'Content-Type': 'application/json' },
            },
          ),
        ),
    );

    await expect(
      requestStream('/conversation', { method: 'POST', body: JSON.stringify({ content: 'hi' }) }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 502,
      message: 'Bad Gateway',
      errors: [],
    });

    await expect(
      requestStream('/conversation', { method: 'POST', body: JSON.stringify({ content: 'hi' }) }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      message: 'Bad Request',
      errors: [],
    });

    await expect(
      requestStream('/conversation', { method: 'POST', body: JSON.stringify({ content: 'hi' }) }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 502,
      message: 'Bad Gateway',
      errors: [],
    });

    await expect(
      requestStream('/conversation', { method: 'POST', body: JSON.stringify({ content: 'hi' }) }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 500,
      message: 'Request failed',
      errors: [],
    });

    await expect(
      requestStream('/conversation', { method: 'POST', body: JSON.stringify({ content: 'hi' }) }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 400,
      message: 'Bad Request',
      errors: [],
    });
  });
});

describe('exportUserData size limit', () => {
  it('aborts and rejects when the export exceeds maxBytes', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('123456'));
        controller.enqueue(new TextEncoder().encode('789012'));
        controller.close();
      },
    });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(stream, { status: 200 })));

    await expect(exportUserData(10)).rejects.toMatchObject({
      status: 413,
      message: 'Export exceeds the maximum allowed size',
    });
  });
});
