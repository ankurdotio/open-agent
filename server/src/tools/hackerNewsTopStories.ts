import { tool } from 'langchain';
import { z } from 'zod';

const HN_API_BASE = 'https://hacker-news.firebaseio.com/v0';
const DEFAULT_STORY_COUNT = 5;
const MAX_STORY_COUNT = 10;
const MAX_ITEM_REQUESTS = 10;
const REQUEST_TIMEOUT_MS = 10_000;

const topStoryIdsSchema = z.array(z.int().positive());

const storyItemSchema = z.object({
  id: z.int().positive(),
  title: z.string().trim().min(1).optional(),
  score: z.number().int().optional(),
  url: z.string().trim().min(1).optional(),
  deleted: z.boolean().optional(),
  dead: z.boolean().optional(),
});

interface StorySummary {
  title: string;
  score: number;
  url: string;
}

async function fetchJson(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { signal });
  if (!response.ok) {
    throw new Error(`Hacker News lookup failed (HTTP ${response.status}).`);
  }
  return response.json();
}

async function fetchStory(id: number, signal: AbortSignal): Promise<StorySummary | null> {
  const raw = await fetchJson(`${HN_API_BASE}/item/${id}.json`, signal);
  if (raw === null) {
    return null;
  }

  const parsed = storyItemSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }

  const { deleted, dead, title, score, url } = parsed.data;
  if (deleted || dead || !title || score === undefined) {
    return null;
  }

  return {
    title,
    score,
    url: url ?? `https://news.ycombinator.com/item?id=${parsed.data.id}`,
  };
}

/** Fetches current top stories from Hacker News with titles, scores, and URLs. */
export default tool(
  async ({ count }) => {
    const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);

    try {
      const rawIds = await fetchJson(`${HN_API_BASE}/topstories.json`, signal);
      const parsedIds = topStoryIdsSchema.safeParse(rawIds);
      if (!parsedIds.success) {
        throw new Error('Hacker News returned an unexpected top stories list.');
      }

      const candidateIds = parsedIds.data.slice(0, MAX_ITEM_REQUESTS);
      if (candidateIds.length === 0) {
        return 'No Hacker News top stories found.';
      }

      const initialCount = Math.min(count, candidateIds.length);
      const initialBatch = await Promise.all(
        candidateIds.slice(0, initialCount).map((id) => fetchStory(id, signal)),
      );

      const stories = initialBatch.filter((story): story is StorySummary => story !== null);

      for (let index = initialCount; index < candidateIds.length && stories.length < count; index += 1) {
        const story = await fetchStory(candidateIds[index], signal);
        if (story !== null) {
          stories.push(story);
        }
      }

      if (stories.length === 0) {
        return 'No Hacker News top stories found.';
      }

      return stories
        .map((story, index) => `${index + 1}. ${story.title} (${story.score} points) - ${story.url}`)
        .join('\n');
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === 'TimeoutError')) {
        throw new Error('Hacker News lookup timed out after 10 seconds.', { cause: error });
      }
      if (error instanceof SyntaxError) {
        throw new Error('Hacker News returned invalid JSON.', { cause: error });
      }
      if (error instanceof TypeError) {
        throw new Error('Could not reach Hacker News.', { cause: error });
      }
      throw error;
    }
  },
  {
    name: 'hacker_news_top_stories',
    description:
      'Fetch current top Hacker News stories with their titles, scores, and URLs when asked about trending developer news.',
    schema: z.object({
      count: z
        .int()
        .min(1)
        .max(MAX_STORY_COUNT)
        .default(DEFAULT_STORY_COUNT)
        .describe('Number of top stories to return, between 1 and 10. Example: 5'),
    }),
  },
);
