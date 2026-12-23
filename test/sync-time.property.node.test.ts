import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isoFromTime } from "../src/sync/iso-time.ts";
import type { SourceEvent } from "../src/sync/types.ts";
import { inWorkingHours } from "../src/sync/working-hours.ts";

// Warn-mode pilot: run by `pnpm test:property`, not by `pnpm test`. A failure prints the seed and
// the path; pass both to `fc.assert` as `seed` and `path` to replay the counterexample.
const SEED = 20261223;
const QUARTER = 15 * 60_000;

describe("isoFromTime", () => {
  it("writes the text of toISOString for every time a Date can hold", () => {
    const limit = 8_640_000_000_000_000;
    const time = fc.oneof(
      // Years 0000 to 9999, which it writes by hand, and the times next to that range.
      fc.integer({ min: -62_167_219_200_000 - 5, max: 253_402_300_799_999 + 5 }),
      fc.integer({ min: -limit, max: limit }),
    );
    fc.assert(
      fc.property(time, (value) => {
        expect(isoFromTime(value)).toBe(new Date(value).toISOString());
      }),
      { seed: SEED, numRuns: 5_000 },
    );
  });
});

/** The zones hold changes of one hour, of half an hour, at midnight, and no change at all. */
const ZONES = [
  "UTC",
  "Europe/Vienna",
  "America/New_York",
  "America/Santiago",
  "Australia/Lord_Howe",
  "Asia/Kolkata",
];
const WORK_DAYS: number[] = [1, 2, 3, 4, 5, 6, 7];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const clocks = new Map(
  ZONES.map((zone) => [
    zone,
    new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    }),
  ]),
);

/** The ISO weekday and the minute of the day that a wall clock in the zone shows. */
function wallClock(zone: string, instant: number): { weekday: number; minute: number } {
  const parts = new Map<string, string>(
    clocks
      .get(zone)
      ?.formatToParts(instant)
      .map(({ type, value }) => [type, value]),
  );
  return {
    weekday: WEEKDAYS.indexOf(parts.get("weekday") ?? "") + 1,
    minute: Number(parts.get("hour")) * 60 + Number(parts.get("minute")),
  };
}

const timeOfDay = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

// The filter reads a time that happens twice as the first one, so a range with an edge in that hour
// can differ from the wall clock. The hour lies before 04:00, and in Santiago after 23:00, so no
// range starts or ends there.
const hours = fc.option(
  fc
    .tuple(fc.integer({ min: 16, max: 92 }), fc.integer({ min: 1, max: 80 }))
    .map(([start, length]) => ({
      from: start * 15,
      to: (start + length > 92 ? 96 : start + length) * 15,
    })),
  { nil: null },
);

/** The nights of 2026 in which clocks change in one of the zones. */
const CHANGES = ["03-08", "03-29", "04-05", "09-06", "10-04", "10-25", "11-01"].map((day) =>
  Date.parse(`2026-${day}T00:00:00Z`),
);

const timedEvent = fc.record({
  // On the quarter hour, so that a look at every quarter hour misses no overlap. Often on the full
  // hour and near a change of the clocks, where the edges of a day and of a range meet the event.
  start: fc
    .tuple(
      fc.oneof(
        fc.integer({ min: 0, max: 729 }).map((day) => Date.UTC(2026, 0, 1 + day)),
        fc
          .tuple(fc.constantFrom(...CHANGES), fc.integer({ min: -2, max: 7 }))
          .map(([change, days]) => change + days * 96 * QUARTER),
      ),
      fc.oneof(
        fc.integer({ min: 0, max: 95 }),
        fc.integer({ min: 0, max: 23 }).map((hour) => hour * 4),
      ),
    )
    .map(([day, quarters]) => day + quarters * QUARTER),
  quarters: fc.oneof(
    fc.constantFrom(0, 4, 8),
    fc.integer({ min: 0, max: 12 }),
    fc.integer({ min: 0, max: 9 * 96 }),
  ),
});

describe("inWorkingHours", () => {
  it("agrees with a wall clock that is read every quarter of an hour", () => {
    fc.assert(
      fc.property(
        timedEvent,
        fc.subarray(WORK_DAYS, { minLength: 1 }),
        hours,
        fc.constantFrom(...ZONES),
        ({ start, quarters }, workDays, range, zone) => {
          // An event without duration is a point, so the clock is read once.
          const looks = Array.from({ length: Math.max(1, quarters) }, (_, index) =>
            wallClock(zone, start + index * QUARTER),
          );
          const expected = looks.some(
            ({ weekday, minute }) =>
              workDays.includes(weekday) &&
              (range === null || (range.from <= minute && minute < range.to)),
          );
          const event = {
            start: new Date(start).toISOString(),
            end: new Date(start + quarters * QUARTER).toISOString(),
            allDay: false,
          } as SourceEvent;
          const options = {
            workDays,
            workStart: range ? timeOfDay(range.from) : "",
            workEnd: range ? timeOfDay(range.to) : "",
            workTimeZone: zone,
          };
          expect(inWorkingHours(event, options)).toBe(expected);
        },
      ),
      { seed: SEED, numRuns: 3_000 },
    );
  });
});
