import { describe, expect, it } from "vitest";
import {
  countsAsBusy,
  findFreeTime,
  freeBusy,
  workingHoursOf,
  workingWindows,
  type AvailabilityEvent,
} from "../src/availability.ts";

const at = (iso: string) => Date.parse(iso);
const busy = (start: string, end: string, extra: Partial<AvailabilityEvent> = {}) => ({
  start: at(start),
  end: at(end),
  showAs: "busy" as const,
  ...extra,
});
const iso = (intervals: { start: number; end: number }[]) =>
  intervals.map(({ start, end }) => [new Date(start).toISOString(), new Date(end).toISOString()]);

describe("countsAsBusy", () => {
  it("counts timed events that block their time", () => {
    for (const showAs of ["busy", "tentative", "oof", "workingElsewhere", "unknown"] as const) {
      expect(countsAsBusy(busy("2026-05-04T09:00:00Z", "2026-05-04T10:00:00Z", { showAs }))).toBe(
        true,
      );
    }
  });

  it("does not count free events or events without duration", () => {
    const hour = ["2026-05-04T09:00:00Z", "2026-05-04T10:00:00Z"] as const;
    expect(countsAsBusy(busy(...hour, { showAs: "free" }))).toBe(false);
    expect(countsAsBusy(busy("2026-05-04T09:00:00Z", "2026-05-04T09:00:00Z"))).toBe(false);
    expect(countsAsBusy(busy("2026-05-04T10:00:00Z", "2026-05-04T09:00:00Z"))).toBe(false);
    expect(countsAsBusy({ ...busy(...hour), start: Number.NaN })).toBe(false);
  });
});

describe("freeBusy", () => {
  const from = at("2026-05-04T00:00:00Z");
  const to = at("2026-05-05T00:00:00Z");

  it("joins overlapping, contained and touching events into sorted stretches", () => {
    const events = [
      busy("2026-05-04T14:00:00Z", "2026-05-04T15:00:00Z"),
      busy("2026-05-04T09:00:00Z", "2026-05-04T11:00:00Z"),
      busy("2026-05-04T10:00:00Z", "2026-05-04T12:00:00Z"),
      busy("2026-05-04T10:15:00Z", "2026-05-04T10:45:00Z"),
      busy("2026-05-04T15:00:00Z", "2026-05-04T15:30:00Z"),
    ];
    expect(iso(freeBusy(events, from, to))).toEqual([
      ["2026-05-04T09:00:00.000Z", "2026-05-04T12:00:00.000Z"],
      ["2026-05-04T14:00:00.000Z", "2026-05-04T15:30:00.000Z"],
    ]);
  });

  it("keeps a gap of one minute between two events", () => {
    const events = [
      busy("2026-05-04T09:00:00Z", "2026-05-04T10:00:00Z"),
      busy("2026-05-04T10:01:00Z", "2026-05-04T11:00:00Z"),
    ];
    expect(freeBusy(events, from, to)).toHaveLength(2);
  });

  it("cuts events to the window", () => {
    const events = [
      busy("2026-05-03T22:00:00Z", "2026-05-04T01:00:00Z"),
      busy("2026-05-04T23:00:00Z", "2026-05-05T02:00:00Z"),
      busy("2026-05-05T03:00:00Z", "2026-05-05T04:00:00Z"),
    ];
    expect(iso(freeBusy(events, from, to))).toEqual([
      ["2026-05-04T00:00:00.000Z", "2026-05-04T01:00:00.000Z"],
      ["2026-05-04T23:00:00.000Z", "2026-05-05T00:00:00.000Z"],
    ]);
  });

  it("leaves out zero-length events and free events", () => {
    const events = [
      busy("2026-05-04T09:00:00Z", "2026-05-04T09:00:00Z"),
      busy("2026-05-04T00:00:00Z", "2026-05-05T00:00:00Z", { showAs: "free" }),
      busy("2026-05-04T11:00:00Z", "2026-05-04T12:00:00Z", { showAs: "free" }),
    ];
    expect(freeBusy(events, from, to)).toEqual([]);
  });

  it("has no busy time in an empty or reversed window", () => {
    const events = [busy("2026-05-04T09:00:00Z", "2026-05-04T10:00:00Z")];
    expect(freeBusy(events, from, from)).toEqual([]);
    expect(freeBusy(events, to, from)).toEqual([]);
  });
});

describe("findFreeTime", () => {
  const from = at("2026-05-04T08:00:00Z");
  const to = at("2026-05-04T12:00:00Z");

  it("returns the gaps between busy stretches that are at least the duration long", () => {
    const events = [
      busy("2026-05-04T09:00:00Z", "2026-05-04T09:30:00Z"),
      busy("2026-05-04T10:00:00Z", "2026-05-04T11:00:00Z"),
    ];
    expect(iso(findFreeTime(events, from, to, 30, null, "UTC"))).toEqual([
      ["2026-05-04T08:00:00.000Z", "2026-05-04T09:00:00.000Z"],
      ["2026-05-04T09:30:00.000Z", "2026-05-04T10:00:00.000Z"],
      ["2026-05-04T11:00:00.000Z", "2026-05-04T12:00:00.000Z"],
    ]);
    expect(iso(findFreeTime(events, from, to, 31, null, "UTC"))).toEqual([
      ["2026-05-04T08:00:00.000Z", "2026-05-04T09:00:00.000Z"],
      ["2026-05-04T11:00:00.000Z", "2026-05-04T12:00:00.000Z"],
    ]);
  });

  it("treats overlapping events as one busy stretch", () => {
    const events = [
      busy("2026-05-04T08:30:00Z", "2026-05-04T10:00:00Z"),
      busy("2026-05-04T09:00:00Z", "2026-05-04T11:30:00Z"),
    ];
    expect(iso(findFreeTime(events, from, to, 15, null, "UTC"))).toEqual([
      ["2026-05-04T08:00:00.000Z", "2026-05-04T08:30:00.000Z"],
      ["2026-05-04T11:30:00.000Z", "2026-05-04T12:00:00.000Z"],
    ]);
  });

  it("ignores zero-length events", () => {
    const events = [busy("2026-05-04T10:00:00Z", "2026-05-04T10:00:00Z")];
    expect(iso(findFreeTime(events, from, to, 60, null, "UTC"))).toEqual([
      ["2026-05-04T08:00:00.000Z", "2026-05-04T12:00:00.000Z"],
    ]);
  });

  it("finds nothing in a fully busy window", () => {
    const events = [busy("2026-05-04T07:00:00Z", "2026-05-04T13:00:00Z")];
    expect(findFreeTime(events, from, to, 5, null, "UTC")).toEqual([]);
  });

  it("searches only within working hours and days", () => {
    // Monday 4 May to Monday 11 May 2026, UTC; working hours 09:00 to 17:00 on weekdays.
    const hours = workingHoursOf({ days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" });
    const events = [busy("2026-05-05T08:00:00Z", "2026-05-05T10:00:00Z")];
    const free = findFreeTime(
      events,
      at("2026-05-04T00:00:00Z"),
      at("2026-05-11T00:00:00Z"),
      60,
      hours,
      "UTC",
    );
    expect(iso(free)).toEqual([
      ["2026-05-04T09:00:00.000Z", "2026-05-04T17:00:00.000Z"],
      ["2026-05-05T10:00:00.000Z", "2026-05-05T17:00:00.000Z"],
      ["2026-05-06T09:00:00.000Z", "2026-05-06T17:00:00.000Z"],
      ["2026-05-07T09:00:00.000Z", "2026-05-07T17:00:00.000Z"],
      ["2026-05-08T09:00:00.000Z", "2026-05-08T17:00:00.000Z"],
    ]);
  });

  it("joins a day that ends at 24:00 with the next that starts at 00:00", () => {
    const hours = workingHoursOf({ start: "00:00", end: "24:00" });
    const free = findFreeTime(
      [],
      at("2026-05-04T00:00:00Z"),
      at("2026-05-07T00:00:00Z"),
      60,
      hours,
      "UTC",
    );
    expect(iso(free)).toEqual([["2026-05-04T00:00:00.000Z", "2026-05-07T00:00:00.000Z"]]);
  });
});

describe("working hours across clock changes", () => {
  it("has a 23-hour day in Vienna when clocks go forward", () => {
    // 29 March 2026: 02:00 CET becomes 03:00 CEST.
    const free = findFreeTime(
      [],
      at("2026-03-28T23:00:00Z"),
      at("2026-03-29T22:00:00Z"),
      60,
      null,
      "Europe/Vienna",
    );
    expect(iso(free)).toEqual([["2026-03-28T23:00:00.000Z", "2026-03-29T22:00:00.000Z"]]);
    const hours = workingHoursOf({ start: "01:00", end: "04:00" });
    // 01:00 CET is 00:00 UTC; 04:00 CEST is 02:00 UTC: two hours, not three.
    expect(
      iso(
        workingWindows(
          at("2026-03-28T23:00:00Z"),
          at("2026-03-29T22:00:00Z"),
          hours,
          "Europe/Vienna",
        ),
      ),
    ).toEqual([["2026-03-29T00:00:00.000Z", "2026-03-29T02:00:00.000Z"]]);
  });

  it("moves a working start that does not exist forward by the change", () => {
    // 02:30 does not exist in Vienna on 29 March 2026; it becomes 03:30 CEST, 01:30 UTC.
    const hours = workingHoursOf({ start: "02:30", end: "05:00" });
    expect(
      iso(
        workingWindows(
          at("2026-03-28T23:00:00Z"),
          at("2026-03-29T22:00:00Z"),
          hours,
          "Europe/Vienna",
        ),
      ),
    ).toEqual([["2026-03-29T01:30:00.000Z", "2026-03-29T03:00:00.000Z"]]);
  });

  it("has a 25-hour day in Vienna when clocks go back", () => {
    // 25 October 2026: 03:00 CEST becomes 02:00 CET. 01:00 CEST is 23:00 UTC the day before;
    // 04:00 CET is 03:00 UTC: four hours, not three.
    const hours = workingHoursOf({ start: "01:00", end: "04:00" });
    const free = findFreeTime(
      [busy("2026-10-25T00:30:00Z", "2026-10-25T01:00:00Z")],
      at("2026-10-24T22:00:00Z"),
      at("2026-10-25T23:00:00Z"),
      60,
      hours,
      "Europe/Vienna",
    );
    expect(iso(free)).toEqual([
      ["2026-10-24T23:00:00.000Z", "2026-10-25T00:30:00.000Z"],
      ["2026-10-25T01:00:00.000Z", "2026-10-25T03:00:00.000Z"],
    ]);
  });

  it("keeps working hours at local time in New York across the spring change", () => {
    // 8 March 2026: 02:00 EST becomes 03:00 EDT. 09:00 to 17:00 is 14:00 to 22:00 UTC before,
    // and 13:00 to 21:00 UTC after.
    const hours = workingHoursOf({ days: [5, 1], start: "09:00", end: "17:00" });
    const free = findFreeTime(
      [busy("2026-03-09T13:00:00Z", "2026-03-09T14:00:00Z")],
      at("2026-03-06T05:00:00Z"),
      at("2026-03-10T04:00:00Z"),
      30,
      hours,
      "America/New_York",
    );
    expect(iso(free)).toEqual([
      ["2026-03-06T14:00:00.000Z", "2026-03-06T22:00:00.000Z"],
      ["2026-03-09T14:00:00.000Z", "2026-03-09T21:00:00.000Z"],
    ]);
  });

  it("keeps working hours at local time in New York across the autumn change", () => {
    // 1 November 2026: 02:00 EDT becomes 01:00 EST. Friday 30 October 09:00 EDT is 13:00 UTC;
    // Monday 2 November 09:00 EST is 14:00 UTC.
    const hours = workingHoursOf({ days: [1, 5], start: "09:00", end: "10:00" });
    expect(
      iso(
        workingWindows(
          at("2026-10-30T04:00:00Z"),
          at("2026-11-03T05:00:00Z"),
          hours,
          "America/New_York",
        ),
      ),
    ).toEqual([
      ["2026-10-30T13:00:00.000Z", "2026-10-30T14:00:00.000Z"],
      ["2026-11-02T14:00:00.000Z", "2026-11-02T15:00:00.000Z"],
    ]);
  });
});

describe("workingHoursOf", () => {
  it("is null without any working-hours argument", () => {
    expect(workingHoursOf({})).toBeNull();
  });

  it("takes the whole day for days without times", () => {
    expect(workingHoursOf({ days: [6, 7] })).toEqual({ days: [6, 7], start: 0, end: 1440 });
  });

  it("reads times as minutes of the day", () => {
    expect(workingHoursOf({ start: "08:30", end: "24:00" })).toEqual({
      days: [],
      start: 510,
      end: 1440,
    });
  });
});
