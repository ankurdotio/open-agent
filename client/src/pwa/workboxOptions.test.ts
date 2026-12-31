import { describe, expect, it } from 'vitest';
import { workboxOptions } from './workboxOptions.ts';

describe('Workbox API request handling', () => {
  it('uses network-only handling for same-origin API requests', () => {
    const apiRoute = workboxOptions.runtimeCaching[0];

    expect(apiRoute?.handler).toBe('NetworkOnly');
    expect(typeof apiRoute?.urlPattern).toBe('function');

    if (!apiRoute || typeof apiRoute.urlPattern !== 'function') {
      throw new Error('Expected a network-only API route matcher');
    }

    const matches = (path: string, sameOrigin = true) =>
      apiRoute.urlPattern({
        url: new URL(`https://quietchat.test${path}`),
        sameOrigin,
      });

    expect(matches('/api/chats')).toBe(true);
    expect(matches('/api')).toBe(true);
    expect(matches('/apiary')).toBe(false);
    expect(matches('/api/chats', false)).toBe(false);
  });

  it('excludes API paths from the navigation fallback', () => {
    const denylist = workboxOptions.navigateFallbackDenylist;

    expect(denylist.some((pattern) => pattern.test('/api'))).toBe(true);
    expect(denylist.some((pattern) => pattern.test('/api/chats'))).toBe(true);
    expect(denylist.some((pattern) => pattern.test('/chats'))).toBe(false);
  });
});
