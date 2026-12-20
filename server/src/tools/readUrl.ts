import { isIP } from 'node:net';
import { tool } from 'langchain';
import { z } from 'zod';

const MAX_TEXT_LENGTH = 4_000;
const MAX_REDIRECTS = 5;
const READABLE_TYPES = /text\/html|text\/plain|application\/xhtml\+xml/i;

function isPrivateIPv4(host: string): boolean {
  const [a, b] = host.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

function isPrivateIPv6(host: string): boolean {
  return (
    host === '::1' ||
    host === '::' ||
    host.startsWith('::ffff:') ||
    /^f[cd]/.test(host) ||
    /^fe[89ab]/.test(host)
  );
}

function isBlockedHost(host: string): boolean {
  const ipVersion = isIP(host);
  if (ipVersion === 4) return isPrivateIPv4(host);
  if (ipVersion === 6) return isPrivateIPv6(host);
  return !host.includes('.') || /\.(localhost|local|internal|localdomain)$/.test(host);
}

function parseSafeUrl(raw: string, base?: string): URL {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    throw new Error(`Invalid URL: ${raw}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Only http and https URLs are allowed.');
  }
  if (url.username || url.password) {
    throw new Error('URLs with credentials are not allowed.');
  }
  const host = url.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();
  if (isBlockedHost(host)) {
    throw new Error(`Blocked: ${url.hostname} is a private or local destination.`);
  }
  return url;
}

async function fetchPage(startUrl: string): Promise<Response> {
  const signal = AbortSignal.timeout(10_000);
  let current = parseSafeUrl(startUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetch(current.href, {
      redirect: 'manual',
      signal,
      headers: { Accept: 'text/html,text/plain', 'User-Agent': 'open-agent-server/1.0' },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error(`Redirect from ${current.href} had no Location header.`);
      current = parseSafeUrl(location, current.href);
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects.');
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, code: string) => {
      const n = Number(code);
      return n <= 0x10ffff ? String.fromCodePoint(n) : ' ';
    })
    .replace(/&nbsp;/g, ' ')
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function collapseSpaces(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function extractPage(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? collapseSpaces(decodeEntities(titleMatch[1])) : '';

  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|head|title|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');

  return { title, text: collapseSpaces(decodeEntities(stripped)) };
}

export default tool(
  async ({ url }) => {
    const res = await fetchPage(url);
    if (!res.ok) {
      throw new Error(`Could not read the page: request failed with status ${res.status}.`);
    }

    const contentType = res.headers.get('content-type') ?? '';
    if (!READABLE_TYPES.test(contentType)) {
      throw new Error(`Cannot read this page: unsupported content type "${contentType || 'unknown'}".`);
    }

    const { title, text } = extractPage(await res.text());
    const capped = text.slice(0, MAX_TEXT_LENGTH).trim();

    return `Title: ${title || '(no title)'}\n\n${capped || '(no readable text)'}`;
  },
  {
    name: 'read_url',
    description:
      'Fetches one public web page and returns its title and readable text (up to 4,000 characters); use it when the user shares a link and wants to know what the page says.',
    schema: z.object({
      url: z
        .string()
        .trim()
        .min(1)
        .describe('Public http or https page address. Example: "https://example.com/article"'),
    }),
  },
);
