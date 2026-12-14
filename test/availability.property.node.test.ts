import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  countsAsBusy,
  findFreeTime,
  freeBusy,
  workingWindows,
  type AvailabilityEvent,
  type Interval,
  type WorkingHours,
} from "../src/availability.ts";

// Warn-mode pilot: run by `pnpm test:property`, not by `pnpm test`. A failure prints the seed and
// the path; pass both to `fc.assert` as `seed` and `path` to replay the counterexample.
const SETTINGS = { seed: 20261214, numRuns: 200 };
const MINUTE = 60_000;
/** Monday 4 May 2026, 00:00 UTC. Times below are minutes after it. */
const BASE = Date.parse("2026-05-04T00:00:00Z");
const SPAN = 3 * 24 * 60;

const showAsArb = fc.constantFrom(
  "free",
  "tentative",
  "busy",
  "oof",
  "workingElsewhere",
  "unknown",
) as fc.Arbitrary<AvailabilityEvent["showAs"]>;

const eventArb: fc.Arbitrary<AvailabilityEvent> = fc
  .record({
    start: fc.integer({ min: -120, max: SPAN + 120 }),
    length: fc.integer({ min: -30, max: 600 }),
    showAs: showAsArb,
  })
  .map(({ start, length, showAs }) => ({
    start: BASE + start * MINUTE,
    end: BASE + (start + length) * MINUTE,
    showAs,
  }));

const windowArb = fc
  .tuple(fc.integer({ min: 0, max: SPAN }), fc.integer({ min: 0, max: SPAN }))
  .map(([a, b]) => ({ from: BASE + Math.min(a, b) * MINUTE, to: BASE + Math.max(a, b) * MINUTE }));

const hoursArb: fc.Arbitrary<WorkingHours | null> = fc.option(
  fc
    .record({
      days: fc.subarray([1, 2, 3, 4, 5, 6, 7]),
      start: fc.integer({ min: 0, max: 1380 }),
      length: fc.integer({ min: 15, max: 1440 }),
    })
    .map(({ days, start, length }) => ({ days, start, end: Math.min(1440, start + length) })),
  { nil: null },
);

const inside = (intervals: readonly Interval[], t: number) =>
  intervals.some((interval) => interval.start <= t && t < interval.end);

/** Sample minutes of a window: its ends and the ends of every event, plus one minute either side. */
function probes(events: readonly AvailabilityEvent[], from: number, to: number): number[] {
  const points = new Set<number>([from, to - MINUTE]);
  for (const event of events) {
    for (const t of [event.start, event.end]) {
      for (const p of [t - MINUTE, t, t + MINUTE]) if (p >= from && p < to) points.add(p);
    }
  }
  return [...points].filter((p) => p >= from && p < to);
}

function sortedAndApart(intervals: readonly Interval[], from: number, to: number) {
  for (const [index, interval] of intervals.entries()) {
    expect(interval.end).toBeGreaterThan(interval.start);
    expect(interval.start).toBeGreaterThanOrEqual(from);
    expect(interval.end).toBeLessThanOrEqual(to);
    const next = intervals[index + 1];
    if (next) expect(next.start).toBeGreaterThan(interval.end);
  }
}

describe("freeBusy properties", () => {
  it("returns sorted stretches that neither overlap nor touch, inside the window", () => {
    fc.assert(
      fc.property(fc.array(eventArb, { maxLength: 30 }), windowArb, (events, { from, to }) => {
        sortedAndApart(freeBusy(events, from, to), from, to);
      }),
      SETTINGS,
    );
  });

  it("covers exactly the times that some busy event covers", () => {
    fc.assert(
      fc.property(fc.array(eventArb, { maxLength: 30 }), windowArb, (events, { from, to }) => {
        const result = freeBusy(events, from, to);
        const counted = events.filter(countsAsBusy);
        for (const t of probes(events, from, to)) {
          expect(inside(result, t)).toBe(inside(counted, t));
        }
      }),
      SETTINGS,
    );
  });

  it("does not depend on the order of the events", () => {
    const shuffledArb = fc
      .array(eventArb, { maxLength: 30 })
      .chain((events) =>
        fc.tuple(
          fc.constant(events),
          fc.shuffledSubarray(events, { minLength: events.length, maxLength: events.length }),
        ),
      );
    fc.assert(
      fc.property(shuffledArb, windowArb, ([events, shuffled], { from, to }) => {
        expect(freeBusy(shuffled, from, to)).toEqual(freeBusy(events, from, to));
      }),
      SETTINGS,
    );
  });
});

describe("findFreeTime properties", () => {
  const durationArb = fc.integer({ min: 5, max: 480 });

  it("returns stretches of at least the duration that hold no busy time", () => {
    fc.assert(
      fc.property(
        fc.array(eventArb, { maxLength: 30 }),
        windowArb,
        durationArb,
        hoursArb,
        (events, { from, to }, duration, hours) => {
          const free = findFreeTime(events, from, to, duration, hours, "UTC");
          const busy = freeBusy(events, from, to);
          sortedAndApart(free, from, to);
          for (const interval of free) {
            expect(interval.end - interval.start).toBeGreaterThanOrEqual(duration * MINUTE);
            expect(busy.some((b) => b.start < interval.end && interval.start < b.end)).toBe(false);
          }
        },
      ),
      SETTINGS,
    );
  });

  it("lies within the working hours", () => {
    fc.assert(
      fc.property(
        fc.array(eventArb, { maxLength: 10 }),
        windowArb,
        durationArb,
        hoursArb,
        (events, { from, to }, duration, hours) => {
          const windows = workingWindows(from, to, hours, "UTC");
          for (const interval of findFreeTime(events, from, to, duration, hours, "UTC")) {
            expect(windows.some((w) => w.start <= interval.start && interval.end <= w.end)).toBe(
              true,
            );
          }
        },
      ),
      SETTINGS,
    );
  });

  it("misses no free working time that is long enough", () => {
    fc.assert(
      fc.property(
        fc.array(eventArb, { maxLength: 30 }),
        windowArb,
        durationArb,
        hoursArb,
        (events, { from, to }, duration, hours) => {
          const free = findFreeTime(events, from, to, duration, hours, "UTC");
          const busy = freeBusy(events, from, to);
          const windows = workingWindows(from, to, hours, "UTC");
          for (const t of probes(events, from, to)) {
            const window = windows.find((w) => w.start <= t && t < w.end);
            if (!window || inside(busy, t)) {
              expect(inside(free, t)).toBe(false);
              continue;
            }
            // The free stretch around t: from the last busy end before it to the next busy start.
            const start = Math.max(
              window.start,
              ...busy.filter((b) => b.end <= t).map((b) => b.end),
            );
            const end = Math.min(
              window.end,
              ...busy.filter((b) => b.start > t).map((b) => b.start),
            );
            expect(inside(free, t)).toBe(end - start >= duration * MINUTE);
          }
        },
      ),
      SETTINGS,
    );
  });
});
