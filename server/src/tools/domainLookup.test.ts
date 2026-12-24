import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import domainLookup from './domainLookup.js';

const input = { domain: 'example.com' };

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

it('normalizes the domain and returns only public registration details', async () => {
  const contacts = ['registrant', 'administrative', 'technical', 'billing'].map((role) => ({
    roles: [role],
    vcardArray: [
      'vcard',
      [
        ['fn', {}, 'text', 'Jane Doe'],
        ['email', {}, 'text', 'jane@example.com'],
      ],
    ],
  }));
  vi.mocked(fetch).mockResolvedValue(
    Response.json({
      events: [
        { eventAction: 'expiration', eventDate: '2030-09-12T00:00:00Z' },
        { eventAction: 'registration', eventDate: '2020-09-12T12:34:56Z' },
      ],
      entities: [
        ...contacts,
        {
          roles: ['registrar'],
          vcardArray: [
            'vcard',
            [
              ['version', {}, 'text', '4.0'],
              ['fn', {}, 'text', 'Example Registrar'],
            ],
          ],
        },
      ],
      status: ['active', 'client transfer prohibited'],
      nameservers: [1, 2, 3, 4, 5].map((n) => ({ ldhName: `NS${n}.EXAMPLE.COM` })),
    }),
  );

  const result = await domainLookup.invoke({ domain: '  ExAmPlE.COM  ' });
  expect(fetch).toHaveBeenCalledWith('https://rdap.org/domain/example.com', {
    headers: {
      Accept: 'application/rdap+json, application/json',
      'User-Agent': 'QuietChat/1.0 (RDAP client)',
    },
    redirect: 'follow',
    signal: expect.any(AbortSignal),
  });
  expect(result).toBe(`Registration date: 2020-09-12
Expiry date: 2030-09-12
Registrar: Example Registrar
Status: active, client transfer prohibited
Nameservers: ns1.example.com, ns2.example.com, ns3.example.com, ns4.example.com`);
});

it('shows unknown for missing fields', async () => {
  vi.mocked(fetch).mockResolvedValue(Response.json({}));
  expect(await domainLookup.invoke(input)).toBe(`Registration date: unknown
Expiry date: unknown
Registrar: unknown
Status: unknown
Nameservers: unknown`);
});

it.each([
  [403, 'RDAP denied access (HTTP 403). Registration status is unknown.'],
  [404, 'No RDAP record found for example.com.'],
  [429, 'try again later'],
  [500, 'HTTP 500'],
] as const)('reports HTTP %i', async (status, message) => {
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status }));
  await expect(domainLookup.invoke(input)).rejects.toThrow(message);
});

it.each([
  'https://example.com',
  'example.com/path',
  '127.0.0.1',
  '::1',
  'localhost',
  'a..com',
  '-a.com',
  'a-.com',
  'a_b.com',
  'example.c',
  'example.c2',
  'a'.repeat(64) + '.com',
  'abc.'.repeat(63) + 'in',
])('rejects %s before fetching', async (domain) => {
  await expect(domainLookup.invoke({ domain })).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it('rejects domain names longer than 253 characters before fetching', async () => {
  const domain = 'abc.'.repeat(63) + 'in';
  expect(domain.length).toBe(254);
  await expect(domainLookup.invoke({ domain })).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it('ignores an unreadable contact card when there is no registrar', async () => {
  vi.mocked(fetch).mockResolvedValue(
    Response.json({ entities: [{ roles: ['registrant'], vcardArray: ['vcard', 'jane@example.com'] }] }),
  );
  const result = await domainLookup.invoke(input);
  expect(result).toContain('Registrar: unknown');
  expect(result).not.toContain('jane@example.com');
});
