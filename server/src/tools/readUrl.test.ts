import { lookup } from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import { request as httpRequest } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';
import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import readUrl from './readUrl.js';

vi.mock('node:dns/promises', () => ({ lookup: vi.fn() }));
vi.mock('node:http', () => ({ request: vi.fn() }));
vi.mock('node:https', () => ({ request: vi.fn() }));

const lookupMock = vi.mocked(lookup);
const httpMock = vi.mocked(httpRequest);
const httpsMock = vi.mocked(httpsRequest);

type FakeRequest = EventEmitter & { end(): void; destroy(error?: Error): void };
type Reply = { status: number; headers?: Record<string, string>; body?: string | Readable };
type Handler = (url: URL, index: number) => IncomingMessage;

const reply = ({ status, headers = {}, body = '' }: Reply): IncomingMessage => {
  const stream = typeof body === 'string' ? Readable.from([Buffer.from(body)]) : body;
  return Object.assign(stream, { statusCode: status, headers }) as unknown as IncomingMessage;
};

const page = (body: string, status = 200, type = 'text/html; charset=utf-8') =>
  reply({ status, headers: { 'content-type': type }, body });

const redirect = (location: string) => reply({ status: 302, headers: { location } });

const newRequest = (): FakeRequest => {
  const req = new EventEmitter() as FakeRequest;
  req.destroy = (error) => {
    if (error) req.emit('error', error);
  };
  return req;
};

/** Replaces the node transport: every request gets the handler's reply and nothing touches the network. */
function serve(handler: Handler, transport = httpsMock) {
  let index = 0;
  transport.mockImplementation(((url: URL, _options: unknown, callback: (res: IncomingMessage) => void) => {
    const req = newRequest();
    req.end = () => callback(handler(url, index++));
    return req;
  }) as never);
}

const serveOnce = (...replies: IncomingMessage[]) => serve((_url, index) => replies[index]);

const requestOptions = (index = 0, transport = httpsMock) =>
  transport.mock.calls[index][1] as unknown as { lookup: LookupFunction; agent: boolean; signal: AbortSignal };

/** Calls the connection guard the way a socket does and returns the arguments it passes to its callback. */
const runLookup = (guard: LookupFunction, host: string, options: object = {}) =>
  new Promise<unknown[]>((resolve) => guard(host, options, (...args: unknown[]) => resolve(args)));

const resolveTo = (...addresses: string[]) =>
  lookupMock.mockResolvedValue(
    addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })) as never,
  );

describe('read_url tool', () => {
  beforeEach(() => {
    httpMock.mockReset();
    httpsMock.mockReset();
    lookupMock.mockReset();
    resolveTo('93.184.216.34');
  });

  it('extracts the title and readable text from HTML', async () => {
    serveOnce(
      page(`<html><head><title>Tom &amp; Jerry</title><style>p{color:red}</style></head>
        <body><script>alert('x')</script><h1>Hello</h1><p>Readable   text &lt;here&gt;.</p><!-- hidden --></body></html>`),
    );

    const result = await readUrl.invoke({ url: 'https://example.com/page' });

    expect(result).toBe('Title: Tom & Jerry\n\nHello Readable text <here>.');
    const [url, options] = httpsMock.mock.calls[0] as unknown[];
    expect((url as URL).href).toBe('https://example.com/page');
    expect(options).toEqual(
      expect.objectContaining({
        method: 'GET',
        agent: false,
        signal: expect.any(AbortSignal),
        lookup: expect.any(Function),
      }),
    );
  });

  it('uses the http module for http URLs', async () => {
    serve(() => page('<title>Plain</title><p>Hi.</p>'), httpMock);

    const result = await readUrl.invoke({ url: 'http://example.com/' });

    expect(result).toBe('Title: Plain\n\nHi.');
    expect(httpMock).toHaveBeenCalledTimes(1);
    expect(httpsMock).not.toHaveBeenCalled();
  });

  it.each([
    'file:///etc/passwd',
    'ftp://example.com/file',
    'not a url',
    'http://localhost:3000',
    'http://api.localhost/',
    'http://127.0.0.1/',
    'http://2130706433/',
    'http://10.0.0.5/',
    'http://172.16.0.1/',
    'http://192.168.1.10/',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://printer.local/',
    'http://intranet/',
    'http://user:pass@example.com/',
  ])('rejects the unsafe URL %s without connecting', async (url) => {
    await expect(readUrl.invoke({ url })).rejects.toThrow();

    expect(httpMock).not.toHaveBeenCalled();
    expect(httpsMock).not.toHaveBeenCalled();
  });

  describe('connection-level guard', () => {
    const getGuard = async () => {
      serveOnce(page('<p>ok</p>'));
      await readUrl.invoke({ url: 'https://example.com/' });
      return requestOptions().lookup;
    };

    it('passes the verified public address to the socket (all addresses)', async () => {
      const guard = await getGuard();

      const args = await runLookup(guard, 'example.com', { all: true });

      expect(args).toEqual([null, [{ address: '93.184.216.34', family: 4 }]]);
      expect(lookupMock).toHaveBeenCalledWith('example.com', expect.objectContaining({ all: true }));
    });

    it('passes the verified public address to the socket (single address)', async () => {
      const guard = await getGuard();

      const args = await runLookup(guard, 'example.com');

      expect(args).toEqual([null, '93.184.216.34', 4]);
    });

    it.each([
      ['a private IPv4 address', ['10.0.0.5']],
      ['loopback', ['127.0.0.1']],
      ['a mix of public and private addresses', ['93.184.216.34', '::1']],
      ['an IPv4-mapped IPv6 address', ['::ffff:10.0.0.5']],
    ])('refuses a hostname that resolves to %s', async (_label, addresses) => {
      const guard = await getGuard();
      resolveTo(...addresses);

      const [error] = await runLookup(guard, 'sneaky.example.com', { all: true });

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain('resolves to a private or local address');
    });

    it('refuses a hostname that cannot be resolved', async () => {
      const guard = await getGuard();
      lookupMock.mockRejectedValue(new Error('getaddrinfo ENOTFOUND'));

      const [error] = await runLookup(guard, 'missing.example.com', { all: true });

      expect((error as Error).message).toBe('Could not resolve the host missing.example.com.');
    });

    it('refuses an empty lookup result', async () => {
      const guard = await getGuard();
      resolveTo();

      const [error] = await runLookup(guard, 'empty.example.com', { all: true });

      expect((error as Error).message).toContain('Could not resolve the host');
    });

    it('destroys the request when the socket connects to a private address', async () => {
      httpsMock.mockImplementation((() => {
        const req = newRequest();
        req.end = () => {
          const socket = Object.assign(new EventEmitter(), { remoteAddress: '10.0.0.5' });
          req.emit('socket', socket);
          socket.emit('connect');
        };
        return req;
      }) as never);

      await expect(readUrl.invoke({ url: 'https://example.com/' })).rejects.toThrow(
        'Blocked: connected to a private or local address (10.0.0.5).',
      );
    });

    it('repeats the same guard on every redirect', async () => {
      serveOnce(redirect('/second'), redirect('https://other.example.org/third'), page('<title>End</title><p>Done.</p>'));

      await readUrl.invoke({ url: 'https://example.com/first' });

      expect(httpsMock).toHaveBeenCalledTimes(3);
      const first = requestOptions(0);
      for (const index of [1, 2]) {
        const options = requestOptions(index);
        expect(options.lookup).toBe(first.lookup);
        expect(options.agent).toBe(false);
      }
      expect((httpsMock.mock.calls[2][0] as URL).href).toBe('https://other.example.org/third');
    });
  });

  it('follows a redirect to a public page', async () => {
    serveOnce(redirect('/final'), page('<title>Final</title><p>Arrived.</p>'));

    const result = await readUrl.invoke({ url: 'https://example.com/start' });

    expect(result).toBe('Title: Final\n\nArrived.');
    expect(httpsMock).toHaveBeenCalledTimes(2);
    expect((httpsMock.mock.calls[1][0] as URL).href).toBe('https://example.com/final');
  });

  it('rejects a redirect to a private address', async () => {
    serve(() => redirect('http://127.0.0.1/admin'));

    await expect(readUrl.invoke({ url: 'https://example.com/start' })).rejects.toThrow('Blocked');
    expect(httpsMock).toHaveBeenCalledTimes(1);
    expect(httpMock).not.toHaveBeenCalled();
  });

  it('stops after too many redirects', async () => {
    serve(() => redirect('/loop'));

    await expect(readUrl.invoke({ url: 'https://example.com/loop' })).rejects.toThrow('Too many redirects');
  });

  it('reports a non-success status', async () => {
    serveOnce(page('Not found', 404));

    await expect(readUrl.invoke({ url: 'https://example.com/missing' })).rejects.toThrow('status 404');
  });

  it('rejects content that is not a web page', async () => {
    serveOnce(page('%PDF-1.7', 200, 'application/pdf'));

    await expect(readUrl.invoke({ url: 'https://example.com/file.pdf' })).rejects.toThrow('unsupported content type');
  });

  it('uses a 10-second timeout and reports it', async () => {
    const controller = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    httpsMock.mockImplementation(((_url: URL, options: { signal: AbortSignal }) => {
      const req = newRequest();
      req.end = () => {
        options.signal.addEventListener('abort', () => req.emit('error', new Error('aborted')));
      };
      return req;
    }) as never);

    try {
      const pending = expect(readUrl.invoke({ url: 'https://example.com/slow' })).rejects.toThrow(
        'Request timed out after 10 seconds.',
      );
      await vi.waitFor(() => expect(httpsMock).toHaveBeenCalled());
      controller.abort();
      await pending;

      expect(timeoutSpy).toHaveBeenCalledWith(10_000);
    } finally {
      timeoutSpy.mockRestore();
    }
  });

  it('caps the returned text at 4,000 characters', async () => {
    serveOnce(page(`<title>Long</title><p>${'word '.repeat(5000)}</p>`));

    const result = await readUrl.invoke({ url: 'https://example.com/long' });
    const text = result.split('\n\n')[1];

    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text.length).toBeGreaterThan(3900);
  });

  it('stops reading a very large body instead of downloading all of it', async () => {
    let pulled = 0;
    async function* chunks() {
      for (let i = 0; i < 5000; i++) {
        pulled++;
        yield Buffer.from('word '.repeat(200));
      }
    }
    const body = Readable.from(chunks());
    serveOnce(reply({ status: 200, headers: { 'content-type': 'text/html' }, body }));

    const result = await readUrl.invoke({ url: 'https://example.com/huge' });

    expect(pulled).toBeLessThan(1000);
    expect(body.destroyed).toBe(true);
    expect(result.split('\n\n')[1].length).toBeLessThanOrEqual(4000);
  });

  it('ignores a script or tag that is cut off by the size limit', async () => {
    serveOnce(page('<title>Cut</title><p>Visible.</p><script>var a = "unfinished'));

    const result = await readUrl.invoke({ url: 'https://example.com/cut' });

    expect(result).toBe('Title: Cut\n\nVisible.');
  });

  it('closes the body of a redirect response', async () => {
    const body = Readable.from(['unused']);
    serveOnce(reply({ status: 302, headers: { location: '/final' }, body }), page('<title>Done</title><p>Ok.</p>'));

    await readUrl.invoke({ url: 'https://example.com/start' });

    expect(body.destroyed).toBe(true);
  });

  it('closes the body of an unsuccessful response', async () => {
    const body = Readable.from(['unused']);
    serveOnce(reply({ status: 500, headers: { 'content-type': 'text/html' }, body }));

    await expect(readUrl.invoke({ url: 'https://example.com/error' })).rejects.toThrow('status 500');
    expect(body.destroyed).toBe(true);
  });

  it('closes the body of an unsupported response', async () => {
    const body = Readable.from(['unused']);
    serveOnce(reply({ status: 200, headers: { 'content-type': 'application/pdf' }, body }));

    await expect(readUrl.invoke({ url: 'https://example.com/file.pdf' })).rejects.toThrow(
      'unsupported content type',
    );
    expect(body.destroyed).toBe(true);
  });

  it('caps a very long title', async () => {
    serveOnce(page(`<title>${'T'.repeat(500)}</title><p>Body.</p>`));

    const result = await readUrl.invoke({ url: 'https://example.com/title' });

    expect(result.split('\n\n')[0]).toBe(`Title: ${'T'.repeat(200)}`);
  });


it('handles a 500 KB malformed page promptly', async () => {
  const malformed =
    '<title>Test</title><p>Visible</p><script>' +
    'x'.repeat(499_950);

  serveOnce(page(malformed));

  const start = performance.now();

  const result = await readUrl.invoke({
    url: 'https://example.com/malformed',
  });

  const elapsed = performance.now() - start;

  expect(result).toBe('Title: Test\n\nVisible');
  expect(elapsed).toBeLessThan(2_000);
}, 3_000);

});