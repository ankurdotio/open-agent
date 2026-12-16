import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ipCountry from './ipCountry.js';

describe('IP country tool', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    ['8.8.8.8', 'United States', 'US'],
    ['2606:4700:4700::1111', 'Australia', 'AU'],
  ])('returns only the country and code for %s', async (ip, country, code) => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ success: true, country, country_code: code, city: 'Hidden', latitude: 12 }),
    );

    const result = await ipCountry.invoke({ ip });

    expect(result).toBe(`${country} (${code})`);
    expect(fetch).toHaveBeenCalledWith(`https://ipwho.is/${ip}`, { signal: expect.any(AbortSignal) });
  });

  it.each(['', '999.1.2.3', '2001:::1', 'fe80::1%en0'])('rejects "%s" before calling fetch', async (ip) => {
    await expect(ipCountry.invoke({ ip })).rejects.toThrow('Invalid IP address');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reports an HTTP error', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 429 }));

    await expect(ipCountry.invoke({ ip: '8.8.8.8' })).rejects.toThrow('HTTP 429');
  });

  it('rejects a failed lookup even if the provider includes country fields', async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ success: false, country: 'United States', country_code: 'US' }),
    );

    await expect(ipCountry.invoke({ ip: '8.8.8.8' })).rejects.toThrow('Could not find a country');
  });

  it('rejects incomplete country data', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ success: true, country: 'India' }));

    await expect(ipCountry.invoke({ ip: '8.8.8.8' })).rejects.toThrow('Could not find a country');
  });

  it('reports invalid JSON', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('not JSON'));

    await expect(ipCountry.invoke({ ip: '8.8.8.8' })).rejects.toThrow('invalid JSON');
  });

  it('reports a network failure', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('fetch failed'));

    await expect(ipCountry.invoke({ ip: '8.8.8.8' })).rejects.toThrow('Could not reach');
  });

  it('sets a 10-second timeout and reports it clearly', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    vi.mocked(fetch).mockRejectedValue(new DOMException('Request timed out', 'TimeoutError'));

    await expect(ipCountry.invoke({ ip: '8.8.8.8' })).rejects.toThrow('timed out after 10 seconds');
    expect(timeout).toHaveBeenCalledWith(10_000);
  });
});
