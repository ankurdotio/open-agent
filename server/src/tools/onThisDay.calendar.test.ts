import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import onThisDayTool from "./onThisDay.js";

const mockFetch = vi.fn();

describe("on_this_day tool", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetch);
    mockFetch.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("has the correct name and a description of at least 20 characters", () => {
    expect(onThisDayTool.name).toBe("on_this_day");
    expect(onThisDayTool.description.length).toBeGreaterThanOrEqual(20);
  });

  it("fetches and returns historical events for a valid date", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        events: [
          { year: 1969, text: "Apollo 11 lands on the Moon." },
          { year: 1903, text: "First Tour de France concludes." },
        ],
      }),
    });

    const result = await onThisDayTool.invoke({ month: 7, day: 20 });

    const calledUrl = mockFetch.mock.calls[0][0] as string;
    expect(calledUrl).toMatch(/\/feed\/onthisday\/events\/0?7\/20/);
    expect(result).toContain("1969");
    expect(result).toContain("Apollo 11");
  });

  it("accepts February 29 as a valid historical leap-year date", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        events: [{ year: 2004, text: "Leap day event." }],
      }),
    });

    const result = await onThisDayTool.invoke({ month: 2, day: 29 });

    const calledUrl = mockFetch.mock.calls[0][0] as string;
    expect(calledUrl).toMatch(/\/feed\/onthisday\/events\/0?2\/29/);
    expect(result).toContain("2004");
  });

  it("rejects invalid calendar dates like February 30", async () => {
    await expect(onThisDayTool.invoke({ month: 2, day: 30 })).rejects.toThrow(/Invalid calendar date/);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("rejects out-of-range month values", async () => {
    await expect(
      onThisDayTool.invoke({ month: 13, day: 1 })
    ).rejects.toThrow();
  });

  it("handles failed Wikipedia API responses gracefully", async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 500,
      statusText: "Internal Server Error",
    });

    await expect(onThisDayTool.invoke({ month: 1, day: 1 })).rejects.toThrow(/failed with status 500/);
  });
});
