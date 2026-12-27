import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import dnsLookup from './dnsLookup.js';

describe('dnsLookup', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns DNS records for a valid domain', async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        Status: 0,
        Answer: [{ data: '142.250.72.14', TTL: 300, type: 1 }],
      }),
    );

    const result = await dnsLookup.invoke({
      domain: 'google.com',
      type: 'A',
    });

    expect(result).toBe('A google.com: 142.250.72.14 (TTL 300s)');
  });

  it('uses the actual DNS record type from the answer', async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({
        Status: 0,
        Answer: [{ data: 'google.com', TTL: 300, type: 5 }],
      }),
    );

    const result = await dnsLookup.invoke({
      domain: 'example.com',
      type: 'A',
    });

    expect(result).toBe('CNAME example.com: google.com (TTL 300s)');
  });

  it('normalizes the domain before making the request', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ Status: 0, Answer: [] }));

    await dnsLookup.invoke({
      domain: ' Google.COM ',
      type: 'A',
    });

    const requestUrl = String(vi.mocked(fetch).mock.calls[0]?.[0]);
    const url = new URL(requestUrl);

    expect(url.searchParams.get('name')).toBe('google.com');
    expect(url.searchParams.get('type')).toBe('A');
  });

  it('returns a message when no records are found', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ Status: 0, Answer: [] }));

    const result = await dnsLookup.invoke({
      domain: 'google.com',
      type: 'MX',
    });

    expect(result).toBe('No MX records for google.com.');
  });

  it('throws an error when the domain does not exist', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ Status: 3 }));

    await expect(dnsLookup.invoke({ domain: 'invalid.example', type: 'A' })).rejects.toThrow(
      'The domain invalid.example does not exist.',
    );
  });

  it('throws an error when the DNS server returns SERVFAIL', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ Status: 2 }));

    await expect(dnsLookup.invoke({ domain: 'google.com', type: 'A' })).rejects.toThrow(
      'DNS lookup failed with status 2.',
    );
  });

  it.each(['', '.example.com', 'example..com', '-example.com', 'example-.com'])(
    'rejects an invalid domain: %s',
    async (domain) => {
      await expect(dnsLookup.invoke({ domain, type: 'A' })).rejects.toThrow();

      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('rejects an invalid record type', async () => {
    await expect(
      dnsLookup.invoke({
        domain: 'google.com',
        type: 'PTR' as 'A',
      }),
    ).rejects.toThrow();

    expect(fetch).not.toHaveBeenCalled();
  });

  it('returns at most 10 DNS records', async () => {
    const answers = Array.from({ length: 12 }, (_, index) => ({
      data: `192.0.2.${index + 1}`,
      TTL: 300,
      type: 1,
    }));

    vi.mocked(fetch).mockResolvedValue(Response.json({ Status: 0, Answer: answers }));

    const result = await dnsLookup.invoke({
      domain: 'example.com',
      type: 'A',
    });

    expect(result.split('\n')).toHaveLength(10);
  });

  it('throws an error when the HTTP response is unsuccessful', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 500 }));

    await expect(dnsLookup.invoke({ domain: 'google.com', type: 'A' })).rejects.toThrow(
      'DNS lookup failed (HTTP 500).',
    );
  });

  it('throws an error when the response contains invalid JSON', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('invalid JSON'));

    await expect(dnsLookup.invoke({ domain: 'google.com', type: 'A' })).rejects.toThrow(
      'The DNS lookup service returned invalid JSON.',
    );
  });

  it('throws an error when the fetch request fails', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('fetch failed'));

    await expect(dnsLookup.invoke({ domain: 'google.com', type: 'A' })).rejects.toThrow(
      'Could not reach the DNS lookup service.',
    );
  });

  it('throws an error when the request times out', async () => {
    vi.mocked(fetch).mockRejectedValue(new DOMException('Request timed out', 'TimeoutError'));

    await expect(dnsLookup.invoke({ domain: 'google.com', type: 'A' })).rejects.toThrow(
      'DNS lookup timed out after 10 seconds.',
    );
  });
});
