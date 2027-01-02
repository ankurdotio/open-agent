import { describe, expect, it } from 'vitest';
import splitExpenses from './splitExpenses.js';

type Expense = { paidBy: string; amount: number; splitBetween?: string[] };

const run = (people: string[], expenses: Expense[]) => splitExpenses.invoke({ people, expenses });

/** Turns a text such as "-₹1,300.50" into whole paise (-130050). */
const toPaise = (text: string): number => {
  const sign = text.startsWith('-') ? -1 : 1;
  const [rupees, paise] = text.replace(/[^0-9.]/g, '').split('.');
  return sign * (Number(rupees) * 100 + Number(paise));
};

/** Reads the total, balances and payments back out of the tool's answer. */
function parseResult(result: string, people: string[]) {
  const balances = new Map<string, number>();
  const payments: { from: string; to: string; paise: number }[] = [];
  let total = 0;

  for (const line of result.split('\n')) {
    const totalMatch = line.match(/^Total spent: (₹[\d,]+\.\d{2})$/);
    if (totalMatch) total = toPaise(totalMatch[1]);

    const balanceMatch = line.match(/^(.+): ([+-]?₹[\d,]+\.\d{2})$/);
    if (balanceMatch && people.includes(balanceMatch[1])) {
      balances.set(balanceMatch[1], toPaise(balanceMatch[2]));
    }

    const paymentMatch = line.match(/^(.+) pays (.+) (₹[\d,]+\.\d{2})$/);
    if (paymentMatch) {
      payments.push({ from: paymentMatch[1], to: paymentMatch[2], paise: toPaise(paymentMatch[3]) });
    }
  }
  return { total, balances, payments };
}

/** Applies every payment to the balances and returns what is left for each person. */
function afterPayments(
  balances: Map<string, number>,
  payments: { from: string; to: string; paise: number }[],
) {
  const left = new Map(balances);
  for (const { from, to, paise } of payments) {
    left.set(from, (left.get(from) ?? 0) + paise);
    left.set(to, (left.get(to) ?? 0) - paise);
  }
  return left;
}

describe('split_expenses tool', () => {
  it('splits expenses equally between everyone', async () => {
    const result = await run(
      ['Aman', 'Riya', 'Karan'],
      [
        { paidBy: 'Aman', amount: 3000 },
        { paidBy: 'Riya', amount: 900 },
      ],
    );

    expect(result).toBe(
      [
        'Total spent: ₹3,900.00',
        'Balances (+ gets money back, - owes money):',
        'Aman: +₹1,700.00',
        'Riya: -₹400.00',
        'Karan: -₹1,300.00',
        'Payments:',
        'Karan pays Aman ₹1,300.00',
        'Riya pays Aman ₹400.00',
      ].join('\n'),
    );
  });

  it('shares an expense only between the people in splitBetween', async () => {
    const result = await run(
      ['Aman', 'Riya', 'Karan', 'Meera'],
      [{ paidBy: 'Aman', amount: 1200, splitBetween: ['Riya', 'Karan'] }],
    );

    expect(result).toBe(
      [
        'Total spent: ₹1,200.00',
        'Balances (+ gets money back, - owes money):',
        'Aman: +₹1,200.00',
        'Riya: -₹600.00',
        'Karan: -₹600.00',
        'Meera: ₹0.00',
        'Payments:',
        'Riya pays Aman ₹600.00',
        'Karan pays Aman ₹600.00',
      ].join('\n'),
    );
  });

  it('lets the payer be part of splitBetween', async () => {
    const result = await run(
      ['Aman', 'Riya', 'Karan'],
      [{ paidBy: 'Riya', amount: 600, splitBetween: ['Aman', 'Riya'] }],
    );

    expect(result).toContain('Aman pays Riya ₹300.00');
    expect(parseResult(result, ['Aman', 'Riya', 'Karan']).payments).toHaveLength(1);
  });

  it('gives the leftover paisa to the first people in the people list when 100 is split between 3', async () => {
    const result = await run(['Aman', 'Riya', 'Karan'], [{ paidBy: 'Aman', amount: 100 }]);

    expect(result).toBe(
      [
        'Total spent: ₹100.00',
        'Balances (+ gets money back, - owes money):',
        'Aman: +₹66.66',
        'Riya: -₹33.33',
        'Karan: -₹33.33',
        'Payments:',
        'Riya pays Aman ₹33.33',
        'Karan pays Aman ₹33.33',
      ].join('\n'),
    );
  });

  it('gives the extra paisa to the first person in people, not to the payer', async () => {
    const result = await run(['Aman', 'Riya', 'Karan'], [{ paidBy: 'Riya', amount: 100 }]);

    expect(result).toContain('Aman pays Riya ₹33.34');
    expect(result).toContain('Karan pays Riya ₹33.33');
  });

  it('shares two leftover paise between the first two people', async () => {
    const result = await run(['Aman', 'Riya', 'Karan'], [{ paidBy: 'Karan', amount: 0.05 }]);
    const { balances, total } = parseResult(result, ['Aman', 'Riya', 'Karan']);

    // 5 paise between 3 people: 2, 2 and 1.
    expect(total).toBe(5);
    expect(balances.get('Aman')).toBe(-2);
    expect(balances.get('Riya')).toBe(-2);
    expect(balances.get('Karan')).toBe(4);
  });

  it('says so when everyone is already even', async () => {
    const result = await run(
      ['Aman', 'Riya'],
      [
        { paidBy: 'Aman', amount: 500 },
        { paidBy: 'Riya', amount: 500 },
      ],
    );

    expect(result).toBe(
      [
        'Total spent: ₹1,000.00',
        'Balances (+ gets money back, - owes money):',
        'Aman: ₹0.00',
        'Riya: ₹0.00',
        'Everyone is already even. No payments needed.',
      ].join('\n'),
    );
  });

  it('is even when someone pays only for themselves', async () => {
    const result = await run(['Aman', 'Riya'], [{ paidBy: 'Aman', amount: 250.5, splitBetween: ['Aman'] }]);

    expect(result).toContain('Everyone is already even. No payments needed.');
  });

  it('trims names and ignores case', async () => {
    const result = await run(
      ['Aman', ' Riya '],
      [{ paidBy: '  AMAN ', amount: 200, splitBetween: [' riya', 'aman '] }],
    );

    expect(result).toContain('Riya pays Aman ₹100.00');
  });

  it('shows names exactly as they were written in people', async () => {
    const result = await run(['aMan', 'RIYA'], [{ paidBy: 'aman', amount: 100 }]);

    expect(result).toContain('RIYA pays aMan ₹50.00');
  });

  it('groups large amounts the Indian way', async () => {
    const result = await run(['Aman', 'Riya'], [{ paidBy: 'Aman', amount: 250000 }]);

    expect(result).toContain('Total spent: ₹2,50,000.00');
    expect(result).toContain('Riya pays Aman ₹1,25,000.00');
  });

  it('adds amounts such as 0.1 and 0.2 without floating-point errors', async () => {
    const result = await run(
      ['Aman', 'Riya'],
      [
        { paidBy: 'Aman', amount: 0.1, splitBetween: ['Aman'] },
        { paidBy: 'Aman', amount: 0.2, splitBetween: ['Aman'] },
        { paidBy: 'Riya', amount: 0.3, splitBetween: ['Riya'] },
      ],
    );

    expect(result).toContain('Total spent: ₹0.60');
    expect(result).toContain('Everyone is already even.');
  });

  it('accepts amounts with two decimals such as 0.29 and 19.99', async () => {
    const result = await run(
      ['Aman', 'Riya'],
      [
        { paidBy: 'Aman', amount: 0.29 },
        { paidBy: 'Aman', amount: 19.99 },
      ],
    );

    expect(parseResult(result, ['Aman', 'Riya']).total).toBe(2028);
  });

  it('settles every balance to exactly 0 after all payments', async () => {
    const people = ['Aman', 'Riya', 'Karan', 'Meera', 'Dev'];
    const result = await run(people, [
      { paidBy: 'Aman', amount: 4321.77 },
      { paidBy: 'Riya', amount: 99.99, splitBetween: ['Riya', 'Karan', 'Dev'] },
      { paidBy: 'Karan', amount: 1500 },
      { paidBy: 'Meera', amount: 0.01 },
      { paidBy: 'Dev', amount: 777.77, splitBetween: ['Aman', 'Meera'] },
    ]);

    const { balances, payments } = parseResult(result, people);
    const left = afterPayments(balances, payments);

    expect([...balances.values()].reduce((sum, value) => sum + value, 0)).toBe(0);
    for (const person of people) expect(left.get(person)).toBe(0);
    expect(payments.length).toBeLessThanOrEqual(people.length - 1);
  });

  it('never needs more than people minus 1 payments and always settles exactly (random cases)', async () => {
    // Small seeded random generator, so a failure can be repeated.
    let seed = 20261231;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = (max: number) => Math.floor(random() * max);

    for (let round = 0; round < 300; round++) {
      const people = Array.from({ length: 2 + pick(7) }, (_, i) => `P${i}`);
      const expenses: Expense[] = Array.from({ length: 1 + pick(10) }, () => {
        const expense: Expense = { paidBy: people[pick(people.length)], amount: (1 + pick(500_000)) / 100 };
        if (random() < 0.5) {
          const members = people.filter(() => random() < 0.5);
          if (members.length > 0) expense.splitBetween = members;
        }
        return expense;
      });

      const result = await run(people, expenses);
      const { total, balances, payments } = parseResult(result, people);
      const left = afterPayments(balances, payments);

      expect(total).toBe(expenses.reduce((sum, { amount }) => sum + Math.round(amount * 100), 0));
      expect([...balances.values()].reduce((sum, value) => sum + value, 0)).toBe(0);
      expect(payments.length).toBeLessThanOrEqual(people.length - 1);
      for (const person of people) expect(left.get(person)).toBe(0);
    }
  });

  it('throws an error that names an unknown payer', async () => {
    await expect(run(['Aman', 'Riya'], [{ paidBy: 'Zoya', amount: 100 }])).rejects.toThrow(
      'Unknown name "Zoya" in expense 1 (paidBy)',
    );
  });

  it('throws an error that names an unknown name in splitBetween', async () => {
    await expect(
      run(
        ['Aman', 'Riya'],
        [
          { paidBy: 'Aman', amount: 100 },
          { paidBy: 'Aman', amount: 50, splitBetween: ['Riya', 'Zoya'] },
        ],
      ),
    ).rejects.toThrow('Unknown name "Zoya" in expense 2 (splitBetween)');
  });

  it('throws an error that names a repeated person in people, ignoring case and spaces', async () => {
    await expect(run(['Aman', 'Riya', ' aman '], [{ paidBy: 'Riya', amount: 100 }])).rejects.toThrow(
      'Repeated name in people: "aman"',
    );
  });

  it('throws an error that names a repeated person in splitBetween', async () => {
    await expect(
      run(['Aman', 'Riya'], [{ paidBy: 'Aman', amount: 100, splitBetween: ['Riya', 'RIYA'] }]),
    ).rejects.toThrow('Repeated name in expense 1 (splitBetween): "RIYA"');
  });

  it.each([
    ['zero', 0],
    ['negative', -5],
    ['3 decimals', 10.005],
    ['not finite', Number.POSITIVE_INFINITY],
  ])('rejects an amount that is %s', async (_label, amount) => {
    await expect(run(['Aman', 'Riya'], [{ paidBy: 'Aman', amount }])).rejects.toThrow();
  });

  it('rejects too few or too many people', async () => {
    const expenses = [{ paidBy: 'P0', amount: 10 }];

    await expect(run(['P0'], expenses)).rejects.toThrow();
    await expect(
      run(
        Array.from({ length: 21 }, (_, i) => `P${i}`),
        expenses,
      ),
    ).rejects.toThrow();
  });

  it('accepts 20 people and 50 expenses', async () => {
    const people = Array.from({ length: 20 }, (_, i) => `P${i}`);
    const expenses = Array.from({ length: 50 }, (_, i) => ({ paidBy: people[i % 20], amount: 10 + i }));

    const result = await run(people, expenses);

    expect(result).toContain('Total spent:');
    expect(parseResult(result, people).payments.length).toBeLessThanOrEqual(19);
  });

  it('rejects no expenses, more than 50 expenses and an empty splitBetween', async () => {
    const people = ['Aman', 'Riya'];

    await expect(run(people, [])).rejects.toThrow();
    await expect(
      run(
        people,
        Array.from({ length: 51 }, () => ({ paidBy: 'Aman', amount: 1 })),
      ),
    ).rejects.toThrow();
    await expect(run(people, [{ paidBy: 'Aman', amount: 1, splitBetween: [] }])).rejects.toThrow();
  });

  it('rejects a positive amount that rounds to zero paise', async () => {
    await expect(run(['Aman', 'Riya'], [{ paidBy: 'Aman', amount: 0.000000001 }])).rejects.toThrow();
  });

  it('rejects amounts too large to add up exactly', async () => {
    await expect(run(['Aman', 'Riya'], [{ paidBy: 'Aman', amount: 1e15 }])).rejects.toThrow('too large');
  });
});
