
import { tool } from 'langchain';
import { z } from 'zod';

const currencyFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
});

function roundToPaise(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/** Calculates monthly loan EMI and repayment totals when a user asks about loan costs. */
export default tool(
  ({ principal, annualRatePercent, months }) => {
    const monthlyRate = annualRatePercent / 12 / 100;
    const growth = Math.log1p(monthlyRate);

    const emi =
      monthlyRate === 0
        ? principal / months
        : (principal * monthlyRate) /
          -Math.expm1(-months * growth);

    const roundedEmi = roundToPaise(emi);
    const totalPayment = roundToPaise(roundedEmi * months);
    const totalInterest = roundToPaise(totalPayment - principal);

    return `EMI ${currencyFormatter.format(roundedEmi)} per month for ${months} months. Total payment ${currencyFormatter.format(totalPayment)}, total interest ${currencyFormatter.format(totalInterest)}.`;
  },
  {
    name: 'loan_emi',
    description:
      'Calculate the monthly EMI, total repayment, and total interest for a loan when the user provides its principal, annual interest rate, and repayment duration.',
    schema: z.object({
      principal: z
        .number()
        .finite()
        .gt(0)
        .max(10_000_000_000)
        .describe(
          'Loan principal in rupees, greater than 0 and at most 10000000000, e.g. 1000000',
        ),
      annualRatePercent: z
        .number()
        .finite()
        .min(0)
        .max(50)
        .describe(
          'Annual interest rate as a percentage from 0 to 50, e.g. 10.5',
        ),
      months: z
        .number()
        .int()
        .min(1)
        .max(600)
        .describe(
          'Loan repayment duration in whole months from 1 to 600, e.g. 60',
        ),
    }),
  },
);
