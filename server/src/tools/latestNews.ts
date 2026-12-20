import { tool } from 'langchain';
import { z } from 'zod';

const GOOGLE_NEWS_RSS_URL = 'https://news.google.com/rss/search';
const MAX_RESULTS = 10;

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

type NewsArticle = {
  title: string;
  url: string;
  source: string;
  publishedAt?: string;
};

// Decodes in one pass, so "&amp;lt;" becomes "&lt;" and not "<".
function decodeEntities(value: string): string {
  return value.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity] ?? entity);
}

function readTag(xml: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml);
  if (!match) return undefined;

  const text = match[1].trim();
  const cdata = /^<!\[CDATA\[([\s\S]*?)\]\]>$/.exec(text);
  return cdata ? cdata[1].trim() : decodeEntities(text);
}

function isHttpUrl(value: string | undefined): value is string {
  try {
    const { protocol } = new URL(value ?? '');
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

function parseFeed(xml: string): NewsArticle[] {
  if (!/<rss[\s>]/.test(xml) || !/<channel[\s>]/.test(xml)) {
    throw new Error('Google News returned an invalid RSS feed.');
  }

  const items = xml.match(/<item>[\s\S]*?<\/item>/g) ?? [];

  return items.flatMap((item): NewsArticle[] => {
    const title = readTag(item, 'title');
    const url = readTag(item, 'link');
    if (!title || !isHttpUrl(url)) return [];

    // Google News puts the publisher's homepage in <source url="...">.
    const sourceUrl = /<source[^>]*\surl="([^"]+)"/.exec(item)?.[1];
    const source = isHttpUrl(sourceUrl) ? sourceUrl : url;

    return [
      {
        title,
        url,
        source: new URL(source).hostname,
        publishedAt: readTag(item, 'pubDate'),
      },
    ];
  });
}

async function fetchArticles(query: string, limit: number): Promise<NewsArticle[]> {
  const searchUrl = new URL(GOOGLE_NEWS_RSS_URL);
  searchUrl.search = new URLSearchParams({
    q: `${query} when:7d`,
    hl: 'en-IN',
    gl: 'IN',
    ceid: 'IN:en',
  }).toString();

  const signal = AbortSignal.timeout(10_000);

  let response: Response;
  let xml: string;
  try {
    response = await fetch(searchUrl, { signal });
    xml = await response.text();
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === 'TimeoutError')) {
      throw new Error('Google News RSS request timed out after 10 seconds.', { cause: error });
    }
    throw new Error('Could not reach Google News RSS.', { cause: error });
  }

  if (!response.ok) {
    throw new Error(`Google News RSS returned an HTTP error (${response.status}).`);
  }

  const articles = parseFeed(xml);
  if (articles.length === 0) {
    throw new Error(`No recent news articles found for "${query}".`);
  }

  return articles.slice(0, limit);
}

export default tool(
  async ({ query, limit }) => JSON.stringify(await fetchArticles(query, limit)),
  {
    name: 'latest_news',
    description:
      'Searches Google News RSS for recent articles about a topic and returns titles, source domains, publication times, and links. Use when the user asks for current news or headlines.',
    schema: z.object({
      query: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .describe('News topic to search for. Example: "latest technology news"'),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_RESULTS)
        .default(5)
        .describe('Maximum number of articles to return, from 1 to 10. Example: 5'),
    }),
  },
);