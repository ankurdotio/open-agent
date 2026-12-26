
import { tool } from 'langchain';
import { z } from 'zod';

// GitHub usernames: 1-39 characters, alphanumeric or single hyphens.
const usernameSchema = z
  .string()
  .trim()
  .regex(
    /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i,
    'Invalid GitHub username',
  );

const responseSchema = z.object({
  login: z.string(),
  name: z.string().nullable(),
  bio: z.string().nullable(),
  company: z.string().nullable(),
  location: z.string().nullable(),
  public_repos: z.number(),
  followers: z.number(),
  created_at: z.string(),
  html_url: z.string(),
});

export default tool(
  async ({ username }) => {
    const parsedUsername = usernameSchema.safeParse(username);

    if (!parsedUsername.success) {
      throw new Error('Invalid GitHub username');
    }

    const cleanUsername = parsedUsername.data;

    let res: Response;

    try {
      res = await fetch(
        `https://api.github.com/users/${encodeURIComponent(cleanUsername)}`,
        {
          headers: { Accept: 'application/vnd.github+json' },
          signal: AbortSignal.timeout(10_000),
        },
      );
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new Error('GitHub API request timed out after 10 seconds');
      }

      throw new Error('Failed to fetch GitHub user information');
    }

    if (res.status === 404) {
      throw new Error(`No GitHub user found for "${cleanUsername}".`);
    }

    if (res.status === 403 || res.status === 429) {
      throw new Error(
        'GitHub API rate limit exceeded, try again later',
      );
    }

    if (!res.ok) {
      throw new Error(`GitHub API returned HTTP ${res.status}`);
    }

    let data: unknown;

    try {
      data = await res.json();
    } catch {
      throw new Error('Malformed GitHub API response');
    }

    const validData = responseSchema.safeParse(data);

    if (!validData.success) {
      throw new Error('Unexpected GitHub API response data');
    }

    const profile = validData.data;
    const joinedDate = new Date(profile.created_at);

    if (Number.isNaN(joinedDate.getTime())) {
      throw new Error('Unexpected GitHub account creation date');
    }

    return JSON.stringify({
      username: profile.login,
      ...(profile.name && { name: profile.name }),
      ...(profile.bio && { bio: profile.bio }),
      ...(profile.company && { company: profile.company }),
      ...(profile.location && { location: profile.location }),
      public_repositories: profile.public_repos,
      followers: profile.followers,
      joined_year: joinedDate.getUTCFullYear(),
      profile_url: profile.html_url,
    });
  },
  {
    name: 'github_user',
    description:
      'Retrieves a short public GitHub user profile with their name, bio, company, location, public repository count, followers, join year and profile URL. Use when someone asks about a GitHub developer or username.',
    schema: z.object({
      username: z
        .string()
        .trim()
        .describe(
          'The GitHub username to look up, for example torvalds.',
        ),
    }),
  },
);
