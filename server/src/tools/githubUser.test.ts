
import { describe, it, expect, vi, afterEach } from 'vitest';
import githubUser from './githubUser.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('github user profile tool', () => {
  it('returns a short public profile of a GitHub user', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          login: 'torvalds',
          name: 'Linus Torvalds',
          bio: 'Creator of Linux',
          company: 'Linux Foundation',
          location: 'Portland, Oregon',
          public_repos: 10,
          followers: 200000,
          created_at: '2011-09-03T15:26:22Z',
          html_url: 'https://github.com/torvalds',
          email: 'private@example.com',
        }),
        { status: 200 },
      ),
    );

    vi.stubGlobal('fetch', fetchMock);

    const result = await githubUser.invoke({ username: 'torvalds' });

    expect(JSON.parse(result)).toEqual({
      username: 'torvalds',
      name: 'Linus Torvalds',
      bio: 'Creator of Linux',
      company: 'Linux Foundation',
      location: 'Portland, Oregon',
      public_repositories: 10,
      followers: 200000,
      joined_year: 2011,
      profile_url: 'https://github.com/torvalds',
    });

    expect(result).not.toContain('private@example.com');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/users/torvalds',
      expect.objectContaining({
        headers: expect.objectContaining({
          Accept: 'application/vnd.github+json',
        }),
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it('omits empty profile fields', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          login: 'octocat',
          name: null,
          bio: null,
          company: null,
          location: null,
          public_repos: 0,
          followers: 0,
          created_at: '2011-01-25T18:44:36Z',
          html_url: 'https://github.com/octocat',
        }),
        { status: 200 },
      ),
    );

    vi.stubGlobal('fetch', fetchMock);

    const result = await githubUser.invoke({ username: 'octocat' });

    expect(JSON.parse(result)).toEqual({
      username: 'octocat',
      public_repositories: 0,
      followers: 0,
      joined_year: 2011,
      profile_url: 'https://github.com/octocat',
    });
  });

  it('trims the username before making the API request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          login: 'octocat',
          name: null,
          bio: null,
          company: null,
          location: null,
          public_repos: 8,
          followers: 10,
          created_at: '2011-01-25T18:44:36Z',
          html_url: 'https://github.com/octocat',
        }),
        { status: 200 },
      ),
    );

    vi.stubGlobal('fetch', fetchMock);

    await githubUser.invoke({ username: '  octocat  ' });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/users/octocat',
      expect.any(Object),
    );
  });

  it('throws an error when the GitHub user does not exist', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ message: 'Not Found' }),
        { status: 404 },
      ),
    );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      githubUser.invoke({ username: 'unknown-user' }),
    ).rejects.toThrow('No GitHub user found for "unknown-user".');
  });

  it.each([403, 429])(
    'throws a rate-limit error when GitHub returns HTTP %i',
    async (status) => {
      const fetchMock = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ message: 'rate limit exceeded' }),
          { status },
        ),
      );

      vi.stubGlobal('fetch', fetchMock);

      await expect(
        githubUser.invoke({ username: 'octocat' }),
      ).rejects.toThrow(
        'GitHub API rate limit exceeded, try again later',
      );
    },
  );

  it('throws an error for an invalid GitHub username without calling fetch', async () => {
    const fetchMock = vi.fn();

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      githubUser.invoke({ username: 'bad--username!' }),
    ).rejects.toThrow('Invalid GitHub username');

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws an error when GitHub returns an unexpected response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ login: 'octocat' }),
        { status: 200 },
      ),
    );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      githubUser.invoke({ username: 'octocat' }),
    ).rejects.toThrow('Unexpected GitHub API response data');
  });
});
