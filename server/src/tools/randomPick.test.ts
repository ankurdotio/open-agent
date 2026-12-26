
import { describe, it, expect, vi, beforeEach } from "vitest";
import { randomInt } from "node:crypto";
import randomPick from "./randomPick.js";

vi.mock("node:crypto", () => ({
    randomInt: vi.fn<(min: number, max: number) => number>(),
}));

describe("random_pick tool", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(randomInt).mockReturnValue(0 as never);
    });

    it("should pick unique items", async () => {
        const result = await randomPick.invoke({
            mode: "pick",
            items: ["Apple", "Mango", "Banana"],
            count: 2,
        });

        const output = JSON.parse(result);

        expect(output.result).toHaveLength(2);
        expect(new Set(output.result).size).toBe(2);
        expect(
            output.result.every((item: string) =>
                ["Apple", "Mango", "Banana"].includes(item)
            )
        ).toBe(true);
    });

    it("should default pick count to 1", async () => {
        const result = await randomPick.invoke({
            mode: "pick",
            items: ["Apple", "Mango"],
        });

        expect(JSON.parse(result).result).toHaveLength(1);
    });

    it("should shuffle all items", async () => {
        const items = ["Apple", "Mango", "Banana"];
        const original = [...items];

        const result = await randomPick.invoke({
            mode: "shuffle",
            items,
        });

        const output = JSON.parse(result);

        expect(output.result).toHaveLength(3);
        expect([...output.result].sort()).toEqual([...original].sort());
        expect(items).toEqual(original);
    });

    it("should not modify original list when picking", async () => {
        const items = ["A", "B", "C"];
        const original = [...items];

        await randomPick.invoke({
            mode: "pick",
            items,
            count: 2,
        });

        expect(items).toEqual(original);
    });

    it("should reject duplicate items in pick mode", async () => {
        await expect(
            randomPick.invoke({
                mode: "pick",
                items: ["A", "A"],
                count: 2,
            })
        ).rejects.toThrow(
            "Duplicate items are not allowed in pick mode."
        );
    });

    it("should allow duplicate items in shuffle mode", async () => {
        const items = ["A", "A", "B"];
        const original = [...items];

        const result = await randomPick.invoke({
            mode: "shuffle",
            items,
        });

        const output = JSON.parse(result);

        expect(output.result).toHaveLength(3);
        expect([...output.result].sort()).toEqual(["A", "A", "B"]);
        expect(items).toEqual(original);
    });

    it("should generate random numbers", async () => {
        vi.mocked(randomInt).mockReturnValue(4 as never);

        const result = await randomPick.invoke({
            mode: "number",
            min: 1,
            max: 6,
            count: 2,
        });

        expect(JSON.parse(result).result).toEqual([4, 4]);
        expect(randomInt).toHaveBeenCalledWith(1, 7);
    });

    it("should include minimum value", async () => {
        vi.mocked(randomInt).mockReturnValue(-1000000 as never);

        const result = await randomPick.invoke({
            mode: "number",
            min: -1000000,
            max: 1000000,
            count: 1,
        });

        expect(JSON.parse(result).result).toEqual([-1000000]);
    });

    it("should include maximum value", async () => {
        vi.mocked(randomInt).mockReturnValue(1000000 as never);

        const result = await randomPick.invoke({
            mode: "number",
            min: -1000000,
            max: 1000000,
            count: 1,
        });

        expect(JSON.parse(result).result).toEqual([1000000]);
    });

    it("should allow repeated numbers", async () => {
        vi.mocked(randomInt).mockReturnValue(6 as never);

        const result = await randomPick.invoke({
            mode: "number",
            min: 1,
            max: 6,
            count: 3,
        });

        expect(JSON.parse(result).result).toEqual([6, 6, 6]);
    });

    it("should throw error when count exceeds items", async () => {
        await expect(
            randomPick.invoke({
                mode: "pick",
                items: ["A", "B"],
                count: 3,
            })
        ).rejects.toThrow("Count cannot be greater");
    });

    it("should throw error when min is greater than max", async () => {
        await expect(
            randomPick.invoke({
                mode: "number",
                min: 10,
                max: 1,
                count: 2,
            })
        ).rejects.toThrow("Minimum cannot be greater");
    });

    it("should reject invalid mode", async () => {
        await expect(
            randomPick.invoke({
                mode: "invalid",
                items: ["A", "B"],
            } as never)
        ).rejects.toThrow();
    });

    it("should reject missing items", async () => {
        await expect(
            randomPick.invoke({
                mode: "pick",
            } as never)
        ).rejects.toThrow();
    });

    it("should reject invalid number count", async () => {
        await expect(
            randomPick.invoke({
                mode: "number",
                min: 1,
                max: 10,
                count: 21,
            })
        ).rejects.toThrow();
    });
});
