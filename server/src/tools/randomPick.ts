//   i have solve the issue of randompick tools 
import { randomInt } from 'node:crypto';
import { tool } from 'langchain';
import { z } from 'zod';

const schema = z.object({
  mode: z
    .enum(['pick', 'shuffle', 'number'])
    .describe('Operation to perform. Example: "pick", "shuffle", or "number"'),

  items: z
    .array(z.string())
    .min(2)
    .max(100)
    .optional()
    .describe('List of items. Example: ["Apple", "Mango", "Banana"]'),

  min: z
    .number()
    .int()
    .min(-1000000)
    .max(1000000)
    .optional()
    .describe('Minimum allowed integer, inclusive. Example: 1'),

  max: z
    .number()
    .int()
    .min(-1000000)
    .max(1000000)
    .optional()
    .describe('Maximum allowed integer, inclusive. Example: 6'),

  count: z
    .number()
    .int()
    .min(1)
    .max(100)
    .optional()
    .describe('Number of results to generate. Example: 2'),
});

// Fisher-Yates shuffle algorithm
function shuffleArray(items: string[]): string[] {
  const result = [...items];

  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);

    [result[i], result[j]] = [result[j], result[i]];
  }

  return result;
}

const randomPick = tool(
  async (input) => {
    switch (input.mode) {
      case 'pick': {
        if (!input.items) {
          throw new Error('Items are required for pick mode.');
        }

        // Reject duplicate items
        const uniqueItems = new Set(input.items);

        if (uniqueItems.size !== input.items.length) {
          throw new Error('Duplicate items are not allowed in pick mode.');
        }

        const count = input.count ?? 1;

        if (count > uniqueItems.size) {
          throw new Error(
            'Count cannot be greater than the number of unique items.'
          );
        }

        const shuffled = shuffleArray(input.items);

        return JSON.stringify({
          mode: 'pick',
          result: shuffled.slice(0, count),
        });
      }

      case 'shuffle': {
        if (!input.items) {
          throw new Error('Items are required for shuffle mode.');
        }

        return JSON.stringify({
          mode: 'shuffle',
          result: shuffleArray(input.items),
        });
      }

      case 'number': {
        if (input.min === undefined || input.max === undefined) {
          throw new Error('Both min and max are required for number mode.');
        }

        if (input.min > input.max) {
          throw new Error('Minimum cannot be greater than maximum.');
        }

        const count = input.count ?? 1;

        if (count > 20) {
          throw new Error('Count cannot be greater than 20 for number mode.');
        }

        const numbers = Array.from(
          { length: count },
          () => randomInt(input.min!, input.max! + 1)
        );

        return JSON.stringify({
          mode: 'number',
          result: numbers,
        });
      }
    }
  },
  {
    name: 'random_pick',
    description:
      'Use this tool whenever the user requests a fair random selection, picking items from a list without duplicates, shuffling a list, rolling dice, or generating random whole numbers. All randomness uses cryptographically secure random integers.',
    schema,
  }
);

export default randomPick;
