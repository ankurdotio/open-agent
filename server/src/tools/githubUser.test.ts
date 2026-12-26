import { describe, it, expect, vi, afterEach } from 'vitest';
import githubUser from './githubUser.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('github user profile tool', () => {
  it('returns a compact summary of a public GitHub user profile', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          login: 'torvalds',
          name: 'Linus Torvalds',
          bio: 'Creator of Linux\nand Git',
          company: 'Linux Foundation',
          location: 'Portland, OR',
          public_repos: 8,
          followers: 230000,
          created_at: '2011-09-03T15:26:22Z',
          html_url: 'https://github.com/torvalds',
          following: 0,
        }),
        { status: 200 },
      ),
    );

    vi.stubGlobal('fetch', fetchMock);

    const result = await githubUser.invoke({ username: ' torvalds ' });

    expect(result).toBe(
      [
        'Username: torvalds',
        'Name: Linus Torvalds',
        'Bio: Creator of Linux and Git',
        'Company: Linux Foundation',
        'Location: Portland, OR',
        'Public repositories: 8',
        'Followers: 230000',
        'Joined: 2011',
        'Profile: https://github.com/torvalds',
      ].join('\n'),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/users/torvalds',
      expect.objectContaining({
        headers: expect.objectContaining({
          Accept: 'application/vnd.github+json',
          'User-Agent': 'QuietChat',
        }),
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it('omits null or blank optional profile fields', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          login: 'octocat',
          name: null,
          bio: '   ',
          company: null,
          location: '',
          public_repos: 0,
          followers: 10,
          created_at: '2011-01-25T18:44:36Z',
          html_url: 'https://github.com/octocat',
        }),
        { status: 200 },
      ),
    );

    vi.stubGlobal('fetch', fetchMock);

    const result = await githubUser.invoke({ username: 'octocat' });

    expect(result).toBe(
      [
        'Username: octocat',
        'Public repositories: 0',
        'Followers: 10',
        'Joined: 2011',
        'Profile: https://github.com/octocat',
      ].join('\n'),
    );
  });

  it('throws an error for an invalid username without calling fetch', async () => {
    const fetchMock = vi.fn();

    vi.stubGlobal('fetch', fetchMock);

    await expect(githubUser.invoke({ username: '../repos' })).rejects.toThrow('Invalid GitHub username');
    await expect(githubUser.invoke({ username: '-leading-hyphen' })).rejects.toThrow(
      'Invalid GitHub username',
    );
    await expect(githubUser.invoke({ username: 'a'.repeat(40) })).rejects.toThrow('Invalid GitHub username');

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws an error when the GitHub user is not found', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 }));

    vi.stubGlobal('fetch', fetchMock);

    await expect(githubUser.invoke({ username: 'does-not-exist' })).rejects.toThrow(
      'No GitHub user found for "does-not-exist"',
    );
  });

  it('throws an error when the GitHub API rate limit is exceeded', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ message: 'rate limit exceeded' }), { status: 403 }));

    vi.stubGlobal('fetch', fetchMock);

    await expect(githubUser.invoke({ username: 'torvalds' })).rejects.toThrow(
      'GitHub API rate limit exceeded, try again later',
    );
  });

  it('throws an error when the GitHub API returns HTTP 429', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ message: 'Too Many Requests' }), { status: 429 }));

    vi.stubGlobal('fetch', fetchMock);

    await expect(githubUser.invoke({ username: 'torvalds' })).rejects.toThrow(
      'GitHub API rate limit exceeded, try again later',
    );
  });

  it('throws an error when the GitHub API returns HTTP 500', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ message: 'Server Error' }), { status: 500 }));

    vi.stubGlobal('fetch', fetchMock);

    await expect(githubUser.invoke({ username: 'torvalds' })).rejects.toThrow('GitHub API returned HTTP 500');
  });

  it('throws an error for a malformed JSON response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('not-json', { status: 200 }));

    vi.stubGlobal('fetch', fetchMock);

    await expect(githubUser.invoke({ username: 'torvalds' })).rejects.toThrow(
      'Malformed GitHub API response',
    );
  });

  it('throws an error for an invalid response schema', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ login: 'torvalds' }), { status: 200 }));

    vi.stubGlobal('fetch', fetchMock);

    await expect(githubUser.invoke({ username: 'torvalds' })).rejects.toThrow(
      'Invalid GitHub user response schema',
    );
  });

  it('throws a timeout error when the request times out', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new DOMException('Request timed out', 'TimeoutError'));

    vi.stubGlobal('fetch', fetchMock);

    await expect(githubUser.invoke({ username: 'torvalds' })).rejects.toThrow(
      'GitHub API request timed out after 10 seconds',
    );
  });

  it('throws a connection error when fetch fails', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('fetch failed'));

    vi.stubGlobal('fetch', fetchMock);

    await expect(githubUser.invoke({ username: 'torvalds' })).rejects.toThrow(
      'Failed to connect to the GitHub API',
    );
  });
});
