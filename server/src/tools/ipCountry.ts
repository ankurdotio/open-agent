import { isIP } from 'node:net';
import { tool } from 'langchain';
import { z } from 'zod';

const countryResponse = z.object({
  success: z.literal(true),
  country: z.string().trim().min(1),
  country_code: z.string().regex(/^[A-Z]{2}$/),
});

/** Looks up only the country and country code for a supplied public IP address. */
export default tool(
  async ({ ip }) => {
    // Node accepts IPv6 addresses with a local interface name, such as fe80::1%en0.
    if (isIP(ip) === 0 || ip.includes('%')) {
      throw new Error('Invalid IP address. Enter a public IPv4 or IPv6 address.');
    }

    const signal = AbortSignal.timeout(10_000);
    try {
      const response = await fetch(`https://ipwho.is/${ip}`, { signal });
      if (!response.ok) {
        throw new Error(`IP lookup failed (HTTP ${response.status}).`);
      }

      const result = countryResponse.safeParse(await response.json());
      if (!result.success) {
        throw new Error('Could not find a country for this IP address.');
      }

      return `${result.data.country} (${result.data.country_code})`;
    } catch (error) {
      if (signal.aborted || (error instanceof Error && error.name === 'TimeoutError')) {
        throw new Error('IP lookup timed out after 10 seconds.', { cause: error });
      }
      if (error instanceof SyntaxError) {
        throw new Error('The IP lookup service returned invalid JSON.', { cause: error });
      }
      if (error instanceof TypeError) {
        throw new Error('Could not reach the IP lookup service.', { cause: error });
      }
      throw error;
    }
  },
  {
    name: 'ip_country',
    description: 'Look up the country and country code when a user provides a public IP address.',
    schema: z.object({
      ip: z.string().trim().describe('Public IPv4 or IPv6 address, e.g. 8.8.8.8 or 2001:4860:4860::8888'),
    }),
  },
);
