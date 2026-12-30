import { describe, it, expect, vi, afterEach } from 'vitest';
import githubUser from './githubUser.js';

afterEach(() => {
  vi.unstubAllGlobals();
});
describe('github user profile tool', () => {
  it('returns a public GitHub user profile', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          login: 'torvalds',
          name: 'Linus Torvalds',
          bio: 'Linux creator',
          company: 'Linux Foundation',
          location: 'Portland',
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
      bio: 'Linux creator',
      company: 'Linux Foundation',
      location: 'Portland',
      publicRepositories: 10,
      followers: 200000,
      joinedYear: 2011,
      profileUrl: 'https://github.com/torvalds',
    });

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
    publicRepositories: 0,
    followers: 0,
    joinedYear: 2011,
    profileUrl: 'https://github.com/octocat',
  });
});

it('throws an error when the GitHub user does not exist', async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 }),
  );

  vi.stubGlobal('fetch', fetchMock);

  await expect(
    githubUser.invoke({ username: 'unknown-user' }),
  ).rejects.toThrow('No GitHub user found for "unknown-user".');
});

it.each([403, 429])(
  'throws a rate-limit error for HTTP %i',
  async (status) => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ message: 'rate limit exceeded' }),
        { status },
      ),
    );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      githubUser.invoke({ username: 'torvalds' }),
    ).rejects.toThrow(/rate limit/i);
  },
);

it('rejects invalid GitHub usernames without calling fetch', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);

  await expect(
    githubUser.invoke({ username: '-invalid-' }),
  ).rejects.toThrow(/invalid github username/i);

  expect(fetchMock).not.toHaveBeenCalled();
});

it('throws an error for an unexpected GitHub API response', async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({ login: 'octocat' }),
      { status: 200 },
    ),
  );

  vi.stubGlobal('fetch', fetchMock);

  await expect(
    githubUser.invoke({ username: 'octocat' }),
  ).rejects.toThrow(/unexpected github api response/i);
});

it('throws an error when GitHub API returns a server error', async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({ message: 'Internal Server Error' }),
      { status: 500 },
    ),
  );

  vi.stubGlobal('fetch', fetchMock);

  await expect(
    githubUser.invoke({ username: 'torvalds' }),
  ).rejects.toThrow('GitHub API returned HTTP 500');
});

it('throws an error when GitHub returns malformed JSON', async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response('invalid json', { status: 200 }),
  );

  vi.stubGlobal('fetch', fetchMock);

  await expect(
    githubUser.invoke({ username: 'torvalds' }),
  ).rejects.toThrow(/malformed github api response/i);
});

it('throws an error when the GitHub API request times out', async () => {
  const fetchMock = vi.fn().mockRejectedValue(
    new DOMException('The operation timed out', 'TimeoutError'),
  );

  vi.stubGlobal('fetch', fetchMock);

  await expect(
    githubUser.invoke({ username: 'torvalds' }),
  ).rejects.toThrow(/timed out/i);
});

it('omits blank and whitespace-only profile fields', async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        login: 'octocat',
        name: '   ',
        bio: '',
        company: '  ',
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
    publicRepositories: 0,
    followers: 0,
    joinedYear: 2011,
    profileUrl: 'https://github.com/octocat',
  });
});

it('rejects malformed created_at dates', async () => {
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
        created_at: 'not-a-valid-date',
        html_url: 'https://github.com/octocat',
      }),
      { status: 200 },
    ),
  );

  vi.stubGlobal('fetch', fetchMock);

  await expect(
    githubUser.invoke({ username: 'octocat' }),
  ).rejects.toThrow(/unexpected github api response/i);
});