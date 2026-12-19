import { afterEach, describe, expect, it, vi } from 'vitest';
import currencyConverter from './currencyConverter.js';

describe('currency converter', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('converts USD to INR', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            base: 'USD',
            quote: 'INR',
            rate: 83,
            date: '2026-12-19',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    )
    const result = await currencyConverter.invoke({
      from: 'USD',
      to: 'INR',
      amount: 100,
    });

    expect(result).toBeDefined();
  });
});
