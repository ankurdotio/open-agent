import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ifscLookup from './ifscLookup.js';

const branchDetails = {
  IFSC: 'HDFC0000001',
  BANK: 'HDFC Bank',
  BRANCH: 'TULSIANI CHMBRS - NARIMAN PT',
  CITY: 'GREATER MUMBAI',
  STATE: 'MAHARASHTRA',
  CONTACT: '+910000000000',
};

describe('IFSC lookup tool', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns one short line for a found code', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json(branchDetails));

    const result = await ifscLookup.invoke({ ifsc: 'HDFC0000001' });

    expect(result).toBe(
      'HDFC Bank, TULSIANI CHMBRS - NARIMAN PT, GREATER MUMBAI, MAHARASHTRA (HDFC0000001)',
    );
    expect(result).not.toContain('\n');
    expect(result).not.toContain('+910000000000');
    expect(fetch).toHaveBeenCalledWith('https://ifsc.razorpay.com/HDFC0000001', {
      signal: expect.any(AbortSignal),
    });
  });

  it('trims and uppercases lowercase input', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json(branchDetails));

    await expect(ifscLookup.invoke({ ifsc: ' hdfc0000001 ' })).resolves.toBe(
      'HDFC Bank, TULSIANI CHMBRS - NARIMAN PT, GREATER MUMBAI, MAHARASHTRA (HDFC0000001)',
    );
    expect(fetch).toHaveBeenCalledWith('https://ifsc.razorpay.com/HDFC0000001', {
      signal: expect.any(AbortSignal),
    });
  });

  it('shows Unknown for missing branch details', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ BANK: 'HDFC Bank', CITY: null, STATE: '' }));

    await expect(ifscLookup.invoke({ ifsc: 'HDFC0000001' })).resolves.toBe(
      'HDFC Bank, Unknown branch, Unknown city, Unknown state (HDFC0000001)',
    );
  });

  it.each(['', 'HDFC000001', 'HDFC00000001', 'HDFC1000001', '12340000001', 'HDFC0/00001'])(
    'rejects "%s" before calling fetch',
    async (ifsc) => {
      await expect(ifscLookup.invoke({ ifsc })).rejects.toThrow('Invalid IFSC code');
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('throws a specific error on 404', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json('Not Found', { status: 404 }));

    await expect(ifscLookup.invoke({ ifsc: 'abcd0999999' })).rejects.toThrow(
      new Error('No bank branch found for IFSC ABCD0999999.'),
    );
  });

  it('reports a non-404 HTTP error', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 503 }));

    await expect(ifscLookup.invoke({ ifsc: 'HDFC0000001' })).rejects.toThrow('HTTP 503');
  });

  it('rejects a response without a bank name', async () => {
    vi.mocked(fetch).mockResolvedValue(Response.json({ BRANCH: 'Nariman Point' }));

    await expect(ifscLookup.invoke({ ifsc: 'HDFC0000001' })).rejects.toThrow('incomplete data');
  });

  it('reports invalid JSON', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('not JSON'));

    await expect(ifscLookup.invoke({ ifsc: 'HDFC0000001' })).rejects.toThrow('invalid JSON');
  });

  it('reports a network failure', async () => {
    vi.mocked(fetch).mockRejectedValue(new TypeError('fetch failed'));

    await expect(ifscLookup.invoke({ ifsc: 'HDFC0000001' })).rejects.toThrow('Could not reach');
  });

  it('sets a 10-second timeout and reports it clearly', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    vi.mocked(fetch).mockRejectedValue(new DOMException('Request timed out', 'TimeoutError'));

    await expect(ifscLookup.invoke({ ifsc: 'HDFC0000001' })).rejects.toThrow('timed out after 10 seconds');
    expect(timeout).toHaveBeenCalledWith(10_000);
  });
});
