import { lookup } from 'node:dns/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import readUrl from './readUrl.js';

vi.mock('node:dns/promises', () => ({ lookup: vi.fn() }));

const lookupMock = vi.mocked(lookup);

/** Makes every hostname resolve to the given addresses, so tests never use real DNS. */
const resolveTo = (...addresses: string[]) =>
  lookupMock.mockResolvedValue(
    addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })) as never,
  );

const html = (body: string, status = 200, type = 'text/html; charset=utf-8') =>
  new Response(body, { status, headers: { 'content-type': type } });

const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

describe('read_url tool', () => {
  beforeEach(() => {
    lookupMock.mockReset();
    resolveTo('93.184.216.34');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('extracts the title and readable text from HTML', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      html(`<html><head><title>Tom &amp; Jerry</title><style>p{color:red}</style></head>
        <body><script>alert('x')</script><h1>Hello</h1><p>Readable   text &lt;here&gt;.</p><!-- hidden --></body></html>`),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await readUrl.invoke({ url: 'https://example.com/page' });

    expect(result).toBe('Title: Tom & Jerry\n\nHello Readable text <here>.');
    expect(fetchMock).toHaveBeenCalledWith(
      'https://example.com/page',
      expect.objectContaining({ redirect: 'manual', signal: expect.any(AbortSignal) }),
    );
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
  ])('rejects the unsafe URL %s without fetching', async (url) => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(readUrl.invoke({ url })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a public-looking hostname that resolves to a private IP', async () => {
    resolveTo('10.0.0.5');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(readUrl.invoke({ url: 'https://sneaky.example.com/' })).rejects.toThrow(
      'resolves to a private or local address',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a hostname when any resolved address is private', async () => {
    resolveTo('93.184.216.34', '::1');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(readUrl.invoke({ url: 'https://mixed.example.com/' })).rejects.toThrow('Blocked');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a hostname that cannot be resolved', async () => {
    lookupMock.mockRejectedValue(new Error('getaddrinfo ENOTFOUND'));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(readUrl.invoke({ url: 'https://missing.example.com/' })).rejects.toThrow(
      'Could not resolve the host missing.example.com.',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('follows a redirect to a public page', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(redirect('/final'))
      .mockResolvedValueOnce(html('<title>Final</title><p>Arrived.</p>'));
    vi.stubGlobal('fetch', fetchMock);

    const result = await readUrl.invoke({ url: 'https://example.com/start' });

    expect(result).toBe('Title: Final\n\nArrived.');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toBe('https://example.com/final');
  });

  it('rejects a redirect to a private address', async () => {
    const fetchMock = vi.fn().mockResolvedValue(redirect('http://127.0.0.1/admin'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(readUrl.invoke({ url: 'https://example.com/start' })).rejects.toThrow('Blocked');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects a redirect to a hostname that resolves to a private IP', async () => {
    lookupMock.mockImplementation(((host: string) =>
      Promise.resolve([
        { address: host === 'evil.example.net' ? '127.0.0.1' : '93.184.216.34', family: 4 },
      ])) as never);
    const fetchMock = vi.fn().mockResolvedValue(redirect('https://evil.example.net/admin'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(readUrl.invoke({ url: 'https://example.com/start' })).rejects.toThrow(
      'resolves to a private or local address',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('stops after too many redirects', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => redirect('/loop')));

    await expect(readUrl.invoke({ url: 'https://example.com/loop' })).rejects.toThrow('Too many redirects');
  });

  it('reports a non-success status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(html('Not found', 404)));

    await expect(readUrl.invoke({ url: 'https://example.com/missing' })).rejects.toThrow('status 404');
  });

  it('rejects content that is not a web page', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(html('%PDF-1.7', 200, 'application/pdf')));

    await expect(readUrl.invoke({ url: 'https://example.com/file.pdf' })).rejects.toThrow('unsupported content type');
  });

  it('caps the returned text at 4,000 characters', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(html(`<title>Long</title><p>${'word '.repeat(5000)}</p>`)));

    const result = await readUrl.invoke({ url: 'https://example.com/long' });
    const text = result.split('\n\n')[1];

    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text.length).toBeGreaterThan(3900);
  });

  it('stops reading a very large body instead of downloading all of it', async () => {
    const encoder = new TextEncoder();
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(encoder.encode('word '.repeat(200)));
        if (pulled >= 5000) controller.close();
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response(stream, { headers: { 'content-type': 'text/html' } })),
    );

    const result = await readUrl.invoke({ url: 'https://example.com/huge' });

    expect(pulled).toBeLessThan(1000);
    expect(result.split('\n\n')[1].length).toBeLessThanOrEqual(4000);
  });

  it('ignores a script or tag that is cut off by the size limit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(html('<title>Cut</title><p>Visible.</p><script>var a = "unfinished')),
    );

    const result = await readUrl.invoke({ url: 'https://example.com/cut' });

    expect(result).toBe('Title: Cut\n\nVisible.');
  });
});