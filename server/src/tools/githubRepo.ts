import { tool } from 'langchain';
import { z } from 'zod';

const ownerSchema = z
  .string()
  .regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/, 'Invalid GitHub owner name');

const repoSchema = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[A-Za-z0-9._-]+$/, 'Invalid GitHub repository name')
  .refine((name) => name !== '.' && name !== '..', {
    message: 'Invalid GitHub repository name',
  });

const responseSchema = z.object({
  description: z.string().nullable(),
  stargazers_count: z.number(),
  language: z.string().nullable(),
  html_url: z.string().url(),
});

export default tool(
  async ({ owner, repo }) => {
    const validOwner = ownerSchema.safeParse(owner);
    const validRepo = repoSchema.safeParse(repo);

    if (!validOwner.success || !validRepo.success) {
      throw new Error('Invalid GitHub owner or repository name');
    }

    try {
      const response = await fetch(
        `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
        {
          headers: {
            Accept: 'application/vnd.github+json',
          },
          signal: AbortSignal.timeout(10_000),
        },
      );

      if (response.status === 404) {
        throw new Error('Repository not found or is private');
      }

      if (!response.ok) {
        throw new Error(`GitHub API returned HTTP ${response.status}`);
      }

      const data: unknown = await response.json();
      const validData = responseSchema.safeParse(data);

      if (!validData.success) {
        throw new Error('Invalid GitHub API response');
      }

      return JSON.stringify({
        description: validData.data.description ?? '',
        stars: validData.data.stargazers_count,
        language: validData.data.language ?? '',
        url: validData.data.html_url,
      });
    } catch (error) {
      if (error instanceof Error) {
        if (error.name === 'TimeoutError') {
          throw new Error('GitHub API request timed out after 10 seconds');
        }

        if (error instanceof SyntaxError) {
          throw new Error('Malformed GitHub API response');
        }

        throw error;
      }

      throw new Error('Failed to fetch GitHub repository information');
    }
  },
  {
    name: 'github_repo_summary',
    description:
      'Retrieves a compact summary of a public GitHub repository, including its description, stars, primary language and URL. Use when the user asks about a public GitHub repository.',
    schema: z.object({
      owner: z.string().describe('GitHub repository owner, for example facebook'),
      repo: z.string().describe('GitHub repository name, for example react'),
    }),
  },
);