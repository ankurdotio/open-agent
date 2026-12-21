import { lookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import { isIP } from 'node:net';
import { tool } from 'langchain';
import { z } from 'zod';

const MAX_TEXT_LENGTH = 4_000;
const MAX_BODY_BYTES = 500_000;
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

function normalizeHost(url: URL): string {
  return url.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();
}

/** Parses a URL and throws unless it is a public http(s) address. Also used for every redirect. */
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
  if (isBlockedHost(normalizeHost(url))) {
    throw new Error(`Blocked: ${url.hostname} is a private or local destination.`);
  }
  return url;
}

/** Resolves a hostname and throws if any address it points to is private or local. */
async function assertPublicDns(url: URL, signal: AbortSignal): Promise<void> {
  const host = normalizeHost(url);
  if (isIP(host)) return;

  let addresses: LookupAddress[];
  try {
    addresses = await new Promise<LookupAddress[]>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      lookup(host, { all: true }).then(resolve, reject);
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new Error(`Could not resolve the host ${host}.`);
  }

  if (addresses.length === 0) {
    throw new Error(`Could not resolve the host ${host}.`);
  }
  if (addresses.some(({ address }) => isBlockedHost(address))) {
    throw new Error(`Blocked: ${host} resolves to a private or local address.`);
  }
}

/** Fetches a page and follows redirects by hand, so each destination is checked before it is requested. */
async function fetchPage(startUrl: string): Promise<Response> {
  const signal = AbortSignal.timeout(10_000);
  let current = parseSafeUrl(startUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublicDns(current, signal);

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

/** Reads the body in chunks and stops once enough bytes have arrived, so a huge page is never downloaded in full. */
async function readBody(res: Response): Promise<string> {
  if (!res.body) return '';

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;

  while (bytes < MAX_BODY_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    text += decoder.decode(value, { stream: true });
  }
  await reader.cancel();
  return text;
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
    .replace(/<(script|style)\b[\s\S]*$/i, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/<[^>]*$/, ' ');

  return { title, text: collapseSpaces(decodeEntities(stripped)) };
}

/** Reads one public web page so the assistant can answer from its real content. */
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

    const { title, text } = extractPage(await readBody(res));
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