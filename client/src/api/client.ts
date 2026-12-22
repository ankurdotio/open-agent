export type ApiEnvelope<T> =
  | { success: true; message: string; data: T }
  | { success: false; message: string; error: { code: string; details: { field?: string; message: string }[] } };

export class ApiError extends Error {
  readonly status: number;
  readonly errors: { field?: string; message: string }[];

  constructor(
    message: string,
    status: number,
    errors: { field?: string; message: string }[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
  }
}

let accessToken: string | null = null;
let refreshRequest: Promise<string | null> | null = null;
let onUnauthorized: () => void = () => undefined;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler;
}

async function readJsonPayload<T>(response: Response): Promise<ApiEnvelope<T> | null> {
  try {
    return await response.json() as ApiEnvelope<T>;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

async function throwApiError(response: Response): Promise<never> {
  const payload = await readJsonPayload<unknown>(response);
  if (payload && !payload.success) {
    throw new ApiError(payload.message, response.status, payload.error.details);
  }
  throw new ApiError(response.statusText || 'Request failed', response.status);
}

async function refreshAccessToken(): Promise<string | null> {
  if (!refreshRequest) {
    refreshRequest = fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' })
      .then(async (response) => {
        if (!response.ok) return null;
        const result = await response.json() as ApiEnvelope<{ accessToken: string }>;
        if (!result.success) return null;
        accessToken = result.data.accessToken;
        return result.data.accessToken;
      })
      .finally(() => { refreshRequest = null; });
  }
  return refreshRequest;
}

export async function request<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  if (path === '/auth/refresh') {
    const token = await refreshAccessToken();
    if (!token) {
      onUnauthorized();
      throw new ApiError('Session expired', 401);
    }
    return { accessToken: token } as T;
  }
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  const response = await fetch(`/api${path}`, { ...init, headers, credentials: 'include' });
  if (response.status === 401 && retry && !path.startsWith('/auth/')) {
    let token: string | null;
    try {
      token = await refreshAccessToken();
    } catch (error) {
      accessToken = null;
      onUnauthorized();
      throw error;
    }
    if (token) return request<T>(path, init, false);
    accessToken = null;
    onUnauthorized();
  }
  if (response.status === 401 && !retry && !path.startsWith('/auth/')) {
    accessToken = null;
    onUnauthorized();
  }
  if (!response.ok) await throwApiError(response);
  const payload = await readJsonPayload<T>(response);
  if (!payload) throw new ApiError('Invalid server response', response.status);
  if (!payload.success) throw new ApiError(payload.message, response.status, payload.error.details);
  return payload.data;
}

export async function requestStream(path: string, init: RequestInit): Promise<Response> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  const response = await fetch(`/api${path}`, { ...init, headers, credentials: 'include' });
  let token: string | null = null;
  if (response.status === 401) {
    try {
      token = await refreshAccessToken();
    } catch (error) {
      accessToken = null;
      onUnauthorized();
      throw error;
    }
  }
  if (response.status === 401 && token) {
    headers.set('Authorization', `Bearer ${accessToken}`);
    const retried = await fetch(`/api${path}`, { ...init, headers, credentials: 'include' });
    if (retried.status === 401) {
      accessToken = null;
      onUnauthorized();
    }
    if (!retried.ok) await throwApiError(retried);
    return retried;
  }
  if (response.status === 401) {
    accessToken = null;
    onUnauthorized();
  }
  if (!response.ok) await throwApiError(response);
  return response;
}
