import { describe, it, expect, vi, afterEach } from 'vitest';
import githubRepo from './githubRepo.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GitHub repository summary tool', () => {
  it('returns the summary of a public repository', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          description: 'A JavaScript library',
          stargazers_count: 100,
          language: 'JavaScript',
          html_url: 'https://github.com/facebook/react',
        }),
        { status: 200 },
      ),
    );

    vi.stubGlobal('fetch', fetchMock);

    const result = await githubRepo.invoke({
      owner: 'facebook',
      repo: 'react',
    });

    expect(JSON.parse(result)).toEqual({
      description: 'A JavaScript library',
      stars: 100,
      language: 'JavaScript',
      url: 'https://github.com/facebook/react',
    });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/repos/facebook/react',
      expect.objectContaining({
        headers: {
          Accept: 'application/vnd.github+json',
        },
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it('throws an error for an invalid owner or repository name', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      githubRepo.invoke({
        owner: 'invalid owner',
        repo: 'react',
      }),
    ).rejects.toThrow('Invalid GitHub owner or repository name');

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws an error when the repository is missing or private', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 }),
    );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      githubRepo.invoke({
        owner: 'facebook',
        repo: 'unknown-repo',
      }),
    ).rejects.toThrow('Repository not found or is private');
  });

  it('throws an error when GitHub API returns HTTP 500', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: 'Server Error' }), { status: 500 }),
    );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      githubRepo.invoke({
        owner: 'facebook',
        repo: 'react',
      }),
    ).rejects.toThrow('GitHub API returned HTTP 500');
  });

  it('throws an error for an invalid API response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ description: 'Invalid response' }), { status: 200 }),
    );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      githubRepo.invoke({
        owner: 'facebook',
        repo: 'react',
      }),
    ).rejects.toThrow('Invalid GitHub API response');
  });

  it('throws a timeout error for an aborted request', async () => {
    const fetchMock = vi.fn().mockRejectedValue(
      new DOMException('Request timed out', 'TimeoutError'),
    );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      githubRepo.invoke({
        owner: 'facebook',
        repo: 'react',
      }),
    ).rejects.toThrow('GitHub API request timed out after 10 seconds');
  });
});