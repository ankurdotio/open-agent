import { tool } from "langchain";
import { z } from "zod";

const onThisDaySchema = z.object({
  month: z
    .number()
    .int()
    .min(1)
    .max(12)
    .describe("Month number from 1 (January) to 12 (December)"),
  day: z
    .number()
    .int()
    .min(1)
    .max(31)
    .describe("Day of the month from 1 to 31"),
});

function isValidMonthDay(month: number, day: number): boolean {
  // Using 2024 (a leap year) allows Feb 29 as a valid historical date
  const date = new Date(2024, month - 1, day);
  return date.getMonth() === month - 1 && date.getDate() === day;
}

const onThisDayTool = tool(
  async ({ month, day }) => {
    if (!isValidMonthDay(month, day)) {
      return `Invalid date: month ${month} and day ${day} do not form a valid calendar date.`;
    }

    const paddedMonth = String(month).padStart(2, "0");
    const paddedDay = String(day).padStart(2, "0");
    const url = `https://en.wikipedia.org/api/rest_v1/feed/onthisday/events/${paddedMonth}/${paddedDay}`;

    try {
      const response = await fetch(url, {
        headers: {
          "User-Agent": "open-agent/1.0 (https://github.com/ankurdotio/open-agent)",
        },
      });

      if (!response.ok) {
        return `Failed to fetch events for ${paddedMonth}/${paddedDay} (status ${response.status}).`;
      }

      const data = (await response.json()) as {
        events?: Array<{ year: number; text: string }>;
      };

      const events = data.events?.slice(0, 5) ?? [];
      if (events.length === 0) {
        return `No historical events found for ${paddedMonth}/${paddedDay}.`;
      }

      return events
        .map((event) => `${event.year}: ${event.text}`)
        .join("\n");
    } catch (error) {
      return `Error fetching historical events: ${
        error instanceof Error ? error.message : "Unknown error"
      }`;
    }
  },
  {
    name: "on_this_day",
    description:
      "Fetches notable historical events that occurred on a specific month and day from Wikipedia.",
    schema: onThisDaySchema,
  }
);

export default onThisDayTool;