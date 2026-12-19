import { describe, expect, it } from 'vitest';
import currencyConverter from './currencyConverter.js';

describe('currency converter', () => {
  it('converts USD to INR', async () => {
    const result = await currencyConverter.invoke({
      from: 'USD',
      to: 'INR',
      amount: 100,
    });

    expect(result).toBeDefined();
  });
});
