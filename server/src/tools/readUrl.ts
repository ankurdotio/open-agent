import { lookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import type { ClientRequest, IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import type { LookupFunction, Socket } from 'node:net';
import { tool } from 'langchain';
import { z } from 'zod';

const MAX_TEXT_LENGTH = 4_000;
const MAX_TITLE_LENGTH = 200;
const MAX_BODY_BYTES = 500_000;
const MAX_REDIRECTS = 5;
const READABLE_TYPES = /text\/html|text\/plain|application\/xhtml\+xml/i;
const TIMEOUT_MESSAGE = 'Request timed out after 10 seconds.';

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

/**
 * Connection-level guard. The socket calls this to resolve the hostname, so the address it connects to
 * is the one checked here. A second, separate lookup can never return a different answer.
 */
const safeLookup: LookupFunction = (hostname, options, callback) => {
  const host = hostname.toLowerCase();
  const fail = (message: string) => callback(new Error(message), []);

  lookup(hostname, { ...options, all: true }).then(
    (addresses) => {
      if (addresses.length === 0) return fail(`Could not resolve the host ${host}.`);
      if (addresses.some(({ address }) => isBlockedHost(address))) {
        return fail(`Blocked: ${host} resolves to a private or local address.`);
      }
      if (options.all) return callback(null, addresses);
      return callback(null, addresses[0].address, addresses[0].family);
    },
    () => fail(`Could not resolve the host ${host}.`),
  );
};

/** Second check on the socket itself: if it connected to a private address, the request is destroyed. */
function guardSocket(req: ClientRequest, socket: Socket): void {
  socket.once('connect', () => {
    const address = socket.remoteAddress;
    if (!address || isBlockedHost(address)) {
      req.destroy(new Error(`Blocked: connected to a private or local address${address ? ` (${address})` : ''}.`));
    }
  });
}

/** Sends one GET request with the node http or https module. The same guard is used on every call. */
function requestPage(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
  const send = (url.protocol === 'https:' ? httpsRequest : httpRequest) as typeof httpRequest;

  return new Promise((resolve, reject) => {
    const req = send(
      url,
      {
        method: 'GET',
        agent: false,
        lookup: safeLookup,
        signal,
        headers: { Accept: 'text/html,text/plain', 'User-Agent': 'open-agent-server/1.0' },
      },
      resolve,
    );
    req.on('error', (error) => reject(signal.aborted ? new Error(TIMEOUT_MESSAGE) : error));
    req.on('socket', (socket) => guardSocket(req, socket));
    req.end();
  });
}

/** Closes a response body that will not be read, so the connection is released. */
function discardBody(res: IncomingMessage): void {
  res.destroy();
}

/** Fetches a page and follows redirects by hand, so each destination is checked before it is requested. */
async function fetchPage(startUrl: string, signal: AbortSignal): Promise<IncomingMessage> {
  let current = parseSafeUrl(startUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await requestPage(current, signal);
    const status = res.statusCode ?? 0;

    if (status >= 300 && status < 400) {
      discardBody(res);
      const location = res.headers.location;
      if (!location) throw new Error(`Redirect from ${current.href} had no Location header.`);
      current = parseSafeUrl(location, current.href);
      continue;
    }
    return res;
  }
  throw new Error('Too many redirects.');
}

/** Reads the body in chunks and stops once enough bytes have arrived, so a huge page is never downloaded in full. */
async function readBody(res: IncomingMessage, signal: AbortSignal): Promise<string> {
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;

  try {
    for await (const chunk of res) {
      const buffer = chunk as Buffer;
      bytes += buffer.byteLength;
      text += decoder.decode(buffer, { stream: true });
      if (bytes >= MAX_BODY_BYTES) break;
    }
  } catch (error) {
    if (signal.aborted) throw new Error(TIMEOUT_MESSAGE);
    throw error;
  } finally {
    res.destroy();
  }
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
  let index = 0;
  let title = '';
  let titleParts = '';
  let inTitle = false;
  let inHead = false;
  let ignoredTag: string | null = null;

  const textParts: string[] = [];
  const ignoredTags = new Set([
    'script',
    'style',
    'noscript',
    'svg',
    'template',
  ]);

  while (index < html.length) {
    if (html.startsWith('<!--', index)) {
      const end = html.indexOf('-->', index + 4);
      if (end === -1) break;

      index = end + 3;
      continue;
    }

    if (html[index] !== '<') {
      const end = html.indexOf('<', index);
      const next = end === -1 ? html.length : end;
      const content = html.slice(index, next);

      if (inTitle) {
        titleParts += content;
      } else if (!inHead && !ignoredTag) {
        textParts.push(` ${content} `);
      }

      index = next;
      continue;
    }

    // Find the closing > while respecting quoted attributes.
    let end = index + 1;
    let quote = '';

    while (end < html.length) {
      const char = html[end];

      if (quote) {
        if (char === quote) quote = '';
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === '>') {
        break;
      }

      end++;
    }

    // Stop safely when markup is incomplete.
    if (end >= html.length || quote) break;

    const tag = html.slice(index, end + 1);
    const match = tag.match(/^<\s*(\/?)\s*([a-zA-Z][\w:-]*)/);

    if (match) {
      const closing = match[1] === '/';
      const name = match[2].toLowerCase();

      if (closing) {
        if (name === 'title' && inTitle) {
          title = collapseSpaces(decodeEntities(titleParts));
          inTitle = false;
        }

        if (name === 'head') inHead = false;
        if (ignoredTag === name) ignoredTag = null;
      } else if (name === 'title' && !inTitle) {
        inTitle = true;
        titleParts = '';
      } else if (name === 'head') {
        inHead = true;
      } else if (!ignoredTag && ignoredTags.has(name)) {
        ignoredTag = name;
      }
    }

    index = end + 1;
  }

  if (inTitle) {
    title = collapseSpaces(decodeEntities(titleParts));
  }

  return {
    title,
    text: collapseSpaces(decodeEntities(textParts.join(''))),
  };
}


/** Reads one public web page so the assistant can answer from its real content. */
export default tool(
  async ({ url }) => {
    const signal = AbortSignal.timeout(10_000);
    const res = await fetchPage(url, signal);

    const status = res.statusCode ?? 0;
    if (status < 200 || status >= 300) {
      discardBody(res);
      throw new Error(`Could not read the page: request failed with status ${status}.`);
    }

    const contentType = res.headers['content-type'] ?? '';
    if (!READABLE_TYPES.test(contentType)) {
      discardBody(res);
      throw new Error(`Cannot read this page: unsupported content type "${contentType || 'unknown'}".`);
    }

    const { title, text } = extractPage(await readBody(res, signal));
    const capped = text.slice(0, MAX_TEXT_LENGTH).trim();
    const shortTitle = title.slice(0, MAX_TITLE_LENGTH).trim();

    return `Title: ${shortTitle || '(no title)'}\n\n${capped || '(no readable text)'}`;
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