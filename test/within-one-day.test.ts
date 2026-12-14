import { describe, expect, it } from "vitest";
import { withinOneDay } from "./helpers";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MIDNIGHT = Date.parse("2026-12-14T00:00:00Z");

describe("withinOneDay", () => {
  it("keeps a start whose span ends before midnight", () => {
    const start = MIDNIGHT - 3 * HOUR;
    expect(withinOneDay(start, HOUR)).toBe(start);
  });

  it.each([-3, -1, -0.01, 0.5])("puts the span on one day", (hours) => {
    const start = MIDNIGHT + hours * HOUR;
    const moved = withinOneDay(start, HOUR);
    expect(moved).toBeLessThanOrEqual(start);
    expect(Math.floor(moved / DAY)).toBe(Math.floor((moved + HOUR) / DAY));
  });
});
