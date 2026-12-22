
import { afterEach, describe, expect, it, vi } from 'vitest';
import loanEmi from './loanEmi.js';

describe('loan_emi tool', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('calculates EMI and totals for the issue example without network calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const result = await loanEmi.invoke({
      principal: 1_000_000,
      annualRatePercent: 10,
      months: 60,
    });

    expect(result).toBe(
      'EMI ₹21,247.04 per month for 60 months. Total payment ₹12,74,822.40, total interest ₹2,74,822.40.',
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('calculates a loan with 0% interest', async () => {
    const result = await loanEmi.invoke({
      principal: 120_000,
      annualRatePercent: 0,
      months: 12,
    });

    expect(result).toBe(
      'EMI ₹10,000.00 per month for 12 months. Total payment ₹1,20,000.00, total interest ₹0.00.',
    );
  });

  it('handles an extremely small positive interest rate without returning Infinity', async () => {
    const result = await loanEmi.invoke({
      principal: 1_000_000,
      annualRatePercent: 1e-15,
      months: 60,
    });

    expect(result).toContain('EMI ₹16,666.67');
    expect(result).not.toContain('Infinity');
  });

  it('rejects inputs outside the accepted ranges', async () => {
    await expect(
      loanEmi.invoke({
        principal: 0,
        annualRatePercent: 10,
        months: 60,
      }),
    ).rejects.toThrow();

    await expect(
      loanEmi.invoke({
        principal: 1_000_000,
        annualRatePercent: 51,
        months: 60,
      }),
    ).rejects.toThrow();

    await expect(
      loanEmi.invoke({
        principal: 1_000_000,
        annualRatePercent: 10,
        months: 601,
      }),
    ).rejects.toThrow();
  });
});
