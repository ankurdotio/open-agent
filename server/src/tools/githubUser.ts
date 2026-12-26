import { tool } from 'langchain';
import { z } from 'zod';

// GitHub usernames: 1-39 chars, alphanumeric or single hyphens, no leading/trailing hyphen.
const usernameSchema = z
  .string()
  .min(1)
  .max(39)
  .regex(/^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i, 'Invalid GitHub username');

const githubUserResponseSchema = z.object({
  login: z.string().min(1),
  name: z.string().nullable().optional(),
  bio: z.string().nullable().optional(),
  company: z.string().nullable().optional(),
  location: z.string().nullable().optional(),
  public_repos: z.number().int().nonnegative(),
  followers: z.number().int().nonnegative(),
  created_at: z.string().min(1).optional(),
  html_url: z.string().url(),
});

export default tool(
  async ({ username }) => {
    const normalizedUsername = username.trim();
    const validatedUsername = usernameSchema.safeParse(normalizedUsername);

    if (!validatedUsername.success) {
      throw new Error('Invalid GitHub username');
    }

    let response: Response;

    try {
      response = await fetch(`https://api.github.com/users/${encodeURIComponent(validatedUsername.data)}`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'QuietChat',
        },
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error: unknown) {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new Error('GitHub API request timed out after 10 seconds');
      }

      throw new Error('Failed to connect to the GitHub API');
    }

    if (response.status === 404) {
      throw new Error(`No GitHub user found for "${validatedUsername.data}"`);
    }

    if (response.status === 403 || response.status === 429) {
      throw new Error('GitHub API rate limit exceeded, try again later');
    }

    if (!response.ok) {
      throw new Error(`GitHub API returned HTTP ${response.status}`);
    }

    let rawData: unknown;

    try {
      rawData = await response.json();
    } catch (error: unknown) {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new Error('GitHub API request timed out after 10 seconds');
      }

      if (error instanceof SyntaxError) {
        throw new Error('Malformed GitHub API response');
      }

      throw new Error('Failed to read GitHub API response');
    }

    const parsed = githubUserResponseSchema.safeParse(rawData);

    if (!parsed.success) {
      throw new Error('Invalid GitHub user response schema');
    }

    const user = parsed.data;
    const lines = [`Username: ${user.login}`];

    const name = user.name?.trim();
    if (name) {
      lines.push(`Name: ${name}`);
    }

    const bio = user.bio?.trim().replace(/\s+/g, ' ');
    if (bio) {
      lines.push(`Bio: ${bio}`);
    }

    const company = user.company?.trim();
    if (company) {
      lines.push(`Company: ${company}`);
    }

    const location = user.location?.trim();
    if (location) {
      lines.push(`Location: ${location}`);
    }

    lines.push(`Public repositories: ${user.public_repos}`, `Followers: ${user.followers}`);

    if (user.created_at) {
      const joinedDate = new Date(user.created_at);
      if (!Number.isNaN(joinedDate.getTime())) {
        lines.push(`Joined: ${joinedDate.getUTCFullYear()}`);
      }
    }

    lines.push(`Profile: ${user.html_url}`);

    return lines.join('\n');
  },
  {
    name: 'github_user',
    description:
      'Retrieves a short summary of a public GitHub user profile including name, bio, company, location, public repositories, followers, join year, and profile URL. Use when asked about a GitHub developer or account.',
    schema: z.object({
      username: z.string().describe('GitHub username to look up. Example: "torvalds".'),
    }),
  },
);
