import { tool } from 'langchain';
import { z } from 'zod';

const ROUNDING_TOLERANCE = 1e-6;

/** True when the amount has at most 2 decimals, allowing for floating-point noise such as 0.29 * 100. */
function hasAtMostTwoDecimals(amount: number): boolean {
  return Math.abs(amount * 100 - Math.round(amount * 100)) < ROUNDING_TOLERANCE;
}

/** Formats whole paise as rupees with Indian digit grouping, for example 130000 -> "₹1,300.00". */
function formatMoney(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const rest = String(paise % 100).padStart(2, '0');
  return `₹${rupees.toLocaleString('en-IN')}.${rest}`;
}

function formatBalance(paise: number): string {
  if (paise === 0) return formatMoney(0);
  return `${paise < 0 ? '-' : '+'}${formatMoney(Math.abs(paise))}`;
}

/** Maps each name (trimmed, lower case) to its position in `people`. Repeated names are an error. */
function indexPeople(people: string[]): Map<string, number> {
  const index = new Map<string, number>();
  people.forEach((name: string, position: number) => {
    const key = name.toLowerCase();
    if (index.has(key)) throw new Error(`Repeated name in people: "${name}".`);
    index.set(key, position);
  });
  return index;
}

function findPerson(index: Map<string, number>, name: string, where: string): number {
  const position = index.get(name.toLowerCase());
  if (position === undefined) {
    throw new Error(`Unknown name "${name}" in ${where}. It must match a name in people.`);
  }
  return position;
}

/** Splits whole paise into equal parts. The leftover paise go one at a time to the first parts. */
function shareOut(totalPaise: number, parts: number): number[] {
  const base = Math.floor(totalPaise / parts);
  const leftover = totalPaise % parts;
  return Array.from(
    { length: parts },
    (_: unknown, position: number) => base + (position < leftover ? 1 : 0),
  );
}

interface Expense {
  paidBy: string;
  amount: number;
  splitBetween?: string[];
}

interface SplitInput {
  people: string[];
  expenses: Expense[];
}

interface Payment {
  from: number;
  to: number;
  paise: number;
}

/**
 * Repeatedly matches the person who owes the most with the person who should receive the most.
 * Every payment settles at least one person, so there are never more than people - 1 payments.
 */
function settle(balances: number[]): Payment[] {
  const left = [...balances];
  const payments: Payment[] = [];

  for (;;) {
    let debtor = -1;
    let creditor = -1;

    left.forEach((value: number, position: number) => {
      if (value < 0 && (debtor === -1 || value < left[debtor])) debtor = position;
      if (value > 0 && (creditor === -1 || value > left[creditor])) creditor = position;
    });

    if (debtor === -1 || creditor === -1) return payments;

    const paise = Math.min(-left[debtor], left[creditor]);
    payments.push({ from: debtor, to: creditor, paise });
    left[debtor] += paise;
    left[creditor] -= paise;
  }
}

/** Works out who owes whom after a trip or group outing, using exact whole-paise arithmetic. */
export default tool(
  ({ people, expenses }: SplitInput) => {
    const index = indexPeople(people);
    const balances = people.map(() => 0);
    let total = 0;

    expenses.forEach((expense: Expense, position: number) => {
      const label = `expense ${position + 1}`;
      const payer = findPerson(index, expense.paidBy, `${label} (paidBy)`);
      const paise = Math.round(expense.amount * 100);

      let members: number[];
      if (expense.splitBetween) {
        const seen = new Set<number>();
        members = expense.splitBetween.map((name: string) => {
          const member = findPerson(index, name, `${label} (splitBetween)`);
          if (seen.has(member)) throw new Error(`Repeated name in ${label} (splitBetween): "${name}".`);
          seen.add(member);
          return member;
        });
      } else {
        members = people.map((_: string, member: number) => member);
      }
      members.sort((a: number, b: number) => a - b);

      total += paise;
      if (!Number.isSafeInteger(paise) || !Number.isSafeInteger(total)) {
        throw new Error('Amounts are too large to add up exactly.');
      }

      balances[payer] += paise;
      shareOut(paise, members.length).forEach((share: number, turn: number) => {
        balances[members[turn]] -= share;
      });
    });

    const payments = settle(balances);
    const lines = [
      `Total spent: ${formatMoney(total)}`,
      'Balances (+ gets money back, - owes money):',
      ...people.map((name: string, position: number) => `${name}: ${formatBalance(balances[position])}`),
    ];

    if (payments.length === 0) {
      lines.push('Everyone is already even. No payments needed.');
    } else {
      lines.push(
        'Payments:',
        ...payments.map(
          ({ from, to, paise }: Payment) => `${people[from]} pays ${people[to]} ${formatMoney(paise)}`,
        ),
      );
    }

    return lines.join('\n');
  },
  {
    name: 'split_expenses',
    description:
      'Splits shared expenses between people and returns each balance plus a few simple payments that settle everything; use it when the user asks who owes whom after a trip, dinner or shared purchase.',
    schema: z.object({
      people: z
        .array(z.string().trim().min(1))
        .min(2)
        .max(20)
        .describe(
          'Names of everyone sharing the costs, 2 to 20 different names. Example: ["Aman", "Riya", "Karan"]',
        ),
      expenses: z
        .array(
          z.object({
            paidBy: z
              .string()
              .trim()
              .min(1)
              .describe(
                'Name of the person who paid, exactly as in people (case does not matter). Example: "Aman"',
              ),
            amount: z
              .number()
              .positive()
              .refine((amount) => Math.round(amount * 100) >= 1, 'amount must be at least one paise')
              .refine(hasAtMostTwoDecimals, 'amount can have at most 2 decimals')
              .describe('Amount paid in rupees, more than 0 and with at most 2 decimals. Example: 3000'),
            splitBetween: z
              .array(z.string().trim().min(1))
              .min(1)
              .optional()
              .describe(
                'Names of the people who share this expense. Leave it out to share equally between everyone. Example: ["Riya", "Karan"]',
              ),
          }),
        )
        .min(1)
        .max(50)
        .describe(
          'List of 1 to 50 expenses. Example: [{"paidBy": "Aman", "amount": 3000}, {"paidBy": "Riya", "amount": 900, "splitBetween": ["Riya", "Karan"]}]',
        ),
    }),
  },
);
