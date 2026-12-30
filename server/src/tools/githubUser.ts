import { tool } from "langchain"
import z from 'zod';

const usernameSchma = z
  .string()
  .trim()
  .regex(/^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i, 'Invalid GitHub username');

const responseSchema = z.object({
  login: z.string(),
  name: z.string().nullable(),
  bio: z.string().nullable(),
  company: z.string().nullable(),
  location: z.string().nullable(),
  public_repos: z.number(),
  followers: z.number(),
  created_at: z.string().refine(
  (value) => !Number.isNaN(Date.parse(value)),
  'Invalid created_at date',
),
  html_url: z.string(),
});

export default tool(
  async ({ username }) => {
    const parsedUsername = usernameSchma.safeParse(username);

    if (!parsedUsername.success) {
      throw new Error('Invalid GitHub Username');
    }

    try {
      const res = await fetch(`https://api.github.com/users/${encodeURIComponent(parsedUsername.data)}`, {
        headers: {
          Accept: 'application/vnd.github+json',
        },
        signal: AbortSignal.timeout(10_000),
      });

      if (res.status === 404) {
        throw new Error(`No GitHub user found for "${parsedUsername.data}".`);
      }
      if (res.status === 403 || res.status === 429) {
        throw new Error('GitHub API rate limit exceeded. Please try again later.');
      }

      if (!res.ok) {
        throw new Error(`GitHub API returned HTTP ${res.status}`);
      }

      const data: unknown = await res.json();

      const validData = responseSchema.safeParse(data);

      if (!validData.success) {
        throw new Error('Unexpected GitHub API response');
      }

      const profile = {
        username: validData.data.login,
        name: validData.data.name?.trim() ?? null,
        bio: validData.data.bio?.trim() ?? null,
        company: validData.data.company?.trim() ?? null,
        location: validData.data.location?.trim() ?? null,
        publicRepositories: validData.data.public_repos,
        followers: validData.data.followers,
        joinedYear: new Date(validData.data.created_at).getUTCFullYear(),
        profileUrl: validData.data.html_url,
      };

      return JSON.stringify(
        Object.fromEntries(Object.entries(profile).filter(([, value]) => value !== null && value !== '')),
      );
    } catch (error) {
      if (error instanceof Error) {
        if (error.name === 'TimeoutError' || error.name === 'AbortError') {
          throw new Error('GitHub API request timed out after 10 seconds');
        }

        if (error instanceof SyntaxError) {
          throw new Error('Malformed GitHub API response');
        }

        throw error;
      }

      throw new Error('Failed to fetch GitHub user information');
    }
  },

  {
    name: 'github_user',
    description:
      'Retrieves a short public GitHub profile. Use when someone asks who a GitHub developer is or wants information about their public profile.',
    schema: z.object({
      username: z.string().describe('The GitHub username to look up, for example torvalds'),
    }),
  },
);
