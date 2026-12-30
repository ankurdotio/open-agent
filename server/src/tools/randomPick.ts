
import { randomInt } from "node:crypto";
import { tool } from "@langchain/core/tools";
import { z } from "zod";

const schema = z.discriminatedUnion("mode", [
    z.object({
        mode: z
            .literal("pick")
            .describe('Use "pick" to randomly select unique items. Example: "pick"'),

        items: z
            .array(z.string())
            .min(2)
            .max(100)
            .describe('List of 2 to 100 items. Example: ["Apple", "Mango", "Banana"]'),

        count: z
            .number()
            .int()
            .min(1)
            .max(100)
            .default(1)
            .describe("Number of unique items to pick. Example: 2"),
    }),

    z.object({
        mode: z
            .literal("shuffle")
            .describe('Use "shuffle" to randomly reorder a list. Example: "shuffle"'),

        items: z
            .array(z.string())
            .min(2)
            .max(100)
            .describe('List of items to shuffle. Example: ["Red", "Blue", "Green"]'),
    }),

    z.object({
        mode: z
            .literal("number")
            .describe('Use "number" to generate random integers. Example: "number"'),

        min: z
            .number()
            .int()
            .min(-1000000)
            .max(1000000)
            .describe("Minimum allowed integer, inclusive. Example: 1"),

        max: z
            .number()
            .int()
            .min(-1000000)
            .max(1000000)
            .describe("Maximum allowed integer, inclusive. Example: 6"),

        count: z
            .number()
            .int()
            .min(1)
            .max(20)
            .describe("How many random numbers to generate. Example: 2"),
    }),
]);

// Fisher-Yates shuffle algorithm
function shuffleArray(items: string[]): string[] {
    const result = [...items];

    for (let i = result.length - 1; i > 0; i--) {
        const j = randomInt(0, i + 1);

        [result[i], result[j]] = [result[j], result[i]];
    }

    return result;
}
//  / tool  for random pick 
const randomPick = tool(
    async (input) => {
        switch (input.mode) {
            case "pick": {
                if (new Set(input.items).size !== input.items.length) {
                    throw new Error("Duplicate items are not allowed in pick mode.");
                }
                if (input.count > input.items.length) {
                    throw new Error(
                        "Count cannot be greater than the number of items."
                    );
                }

                const shuffled = shuffleArray(input.items);

                return JSON.stringify({
                    mode: "pick",
                    result: shuffled.slice(0, input.count),
                });
            }

            case "shuffle": {
                const shuffled = shuffleArray(input.items);

                return JSON.stringify({
                    mode: "shuffle",
                    result: shuffled,
                });
            }

            case "number": {
                if (input.min > input.max) {
                    throw new Error("Minimum cannot be greater than maximum.");
                }

                const numbers = Array.from(
                    { length: input.count },
                    () => randomInt(input.min, input.max + 1)
                );

                return JSON.stringify({
                    mode: "number",
                    result: numbers,
                });
            }
        }
    },
    {
        name: "random_pick",
        description:
            "Use this tool whenever the user requests a fair random selection, picking items from a list without duplicates, shuffling a list, rolling dice, or generating random whole numbers. All randomness uses cryptographically secure random integers.",
        schema,
    }
);

export default randomPick;
