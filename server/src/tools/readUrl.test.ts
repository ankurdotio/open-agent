import { afterEach, describe, expect, it, vi } from 'vitest';
import readUrl from './readUrl.js';

const html = (body: string, status = 200, type = 'text/html; charset=utf-8') =>
  new Response(body, { status, headers: { 'content-type': type } });

const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

describe('read_url tool', () => {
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

  it('stops after too many redirects', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(async () => redirect('/loop')),
    );

    await expect(readUrl.invoke({ url: 'https://example.com/loop' })).rejects.toThrow('Too many redirects');
  });

  it('reports a non-success status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(html('Not found', 404)));

    await expect(readUrl.invoke({ url: 'https://example.com/missing' })).rejects.toThrow('status 404');
  });

  it('rejects content that is not a web page', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(html('%PDF-1.7', 200, 'application/pdf')));

    await expect(readUrl.invoke({ url: 'https://example.com/file.pdf' })).rejects.toThrow(
      'unsupported content type',
    );
  });

  it('caps the returned text at 4,000 characters', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(html(`<title>Long</title><p>${'word '.repeat(5000)}</p>`)),
    );

    const result = await readUrl.invoke({ url: 'https://example.com/long' });
    const text = result.split('\n\n')[1];

    expect(text.length).toBeLessThanOrEqual(4000);
    expect(text.length).toBeGreaterThan(3900);
  });
});
