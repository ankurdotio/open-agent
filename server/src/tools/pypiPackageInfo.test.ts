
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import pypiPackageInfo from './pypiPackageInfo.js';

describe('pypi package info tool', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns Python package information', async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        info: {
          name: 'requests',
          version: '2.32.5',
          summary: 'Python HTTP for Humans.',
          requires_python: '>=3.9',
          home_page: 'https://github.com/psf/requests',
          project_urls: null,
        },
      }),
    );

    await expect(
      pypiPackageInfo.invoke({ packageName: 'requests' }),
    ).resolves.toBe(
      [
        'Name: requests',
        'Latest version: 2.32.5',
        'Summary: Python HTTP for Humans.',
        'Requires Python: >=3.9',
        'Home page: https://github.com/psf/requests',
      ].join('\n'),
    );

    expect(fetch).toHaveBeenCalledWith(
      'https://pypi.org/pypi/requests/json',
      { signal: expect.any(AbortSignal) },
    );
  });

  it('handles missing optional package information', async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        info: {
          name: 'test-package',
          version: '1.0.0',
          summary: null,
          requires_python: null,
          home_page: null,
          project_urls: null,
        },
      }),
    );

    await expect(
      pypiPackageInfo.invoke({ packageName: 'test-package' }),
    ).resolves.toBe(
      [
        'Name: test-package',
        'Latest version: 1.0.0',
        'Summary: not specified',
        'Requires Python: not specified',
      ].join('\n'),
    );
  });

  it('rejects an invalid package name without calling fetch', async () => {
    await expect(
      pypiPackageInfo.invoke({ packageName: '../requests' }),
    ).rejects.toThrow();

    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports when a package does not exist on PyPI', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(null, { status: 404 }),
    );

    await expect(
      pypiPackageInfo.invoke({ packageName: 'unknown-package' }),
    ).rejects.toThrow(
      'PyPI has no package named "unknown-package".',
    );
  });

  it('reports an HTTP error', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(null, { status: 500 }),
    );

    await expect(
      pypiPackageInfo.invoke({ packageName: 'requests' }),
    ).rejects.toThrow(
      'PyPI request failed with status 500.',
    );
  });

  it('throws a Zod validation error for malformed JSON', async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        info: {
          name: 123,
          version: '1.0.0',
          summary: null,
          requires_python: null,
          home_page: null,
          project_urls: null,
        },
      }),
    );

    await expect(
      pypiPackageInfo.invoke({ packageName: 'requests' }),
    ).rejects.toThrow('Invalid input: expected string, received number');
  });

  it('uses project_urls Homepage when home_page is null', async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        info: {
          name: 'requests',
          version: '2.32.5',
          summary: 'Python HTTP for Humans.',
          requires_python: '>=3.9',
          home_page: null,
          project_urls: {
            Homepage: 'https://example.com',
          },
        },
      }),
    );

    await expect(
      pypiPackageInfo.invoke({ packageName: 'requests' }),
    ).resolves.toContain('Home page: https://example.com');
  });
});
