import { blockStatusOf, type ShowAs } from "./sync/types";
import { localDate, localInstant } from "./sync/working-hours";

/**
 * Free/busy and free time, from the times of events alone. Pure: no I/O, no clock. The tools
 * `get_free_busy` and `find_free_time` read the events (`src/mcp-availability.ts`) and call these.
 *
 * Times are instants in milliseconds. Every interval is half-open: it holds its start, not its end.
 */

export interface Interval {
  start: number;
  end: number;
}

/**
 * What an event tells about availability: its time and how it shows. An all-day event comes as
 * the instants of its local midnights. `src/read-model.ts` names these fields.
 */
export interface AvailabilityEvent extends Interval {
  showAs: ShowAs;
}

/** Working hours in one time zone: ISO weekdays (Monday 1 to Sunday 7), minutes of the day. */
export interface WorkingHours {
  days: readonly number[];
  /** Minutes after midnight, 0 to 1439. */
  start: number;
  /** Minutes after midnight, after `start`, at most 1440 (the end of the day). */
  end: number;
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const WHOLE_DAY: Pick<WorkingHours, "start" | "end"> = { start: 0, end: 1440 };

/**
 * Whether an event blocks its time. An event shown as free does not; each other status blocks, as
 * it does for the blocks that the sync writes (`blockStatusOf`). All-day events follow the same
 * rule: an all-day out-of-office blocks its days, an all-day holiday shown as free does not. An
 * event without duration blocks nothing.
 */
export function countsAsBusy(event: AvailabilityEvent): boolean {
  return (
    blockStatusOf(event.showAs) === "blocked" &&
    Number.isFinite(event.start) &&
    Number.isFinite(event.end) &&
    event.end > event.start
  );
}

/** Sorted intervals joined where they overlap or touch. The input is not changed. */
function merged(intervals: readonly Interval[]): Interval[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start || a.end - b.end);
  const out: Interval[] = [];
  for (const interval of sorted) {
    const last = out.at(-1);
    if (last && interval.start <= last.end) last.end = Math.max(last.end, interval.end);
    else out.push({ start: interval.start, end: interval.end });
  }
  return out;
}

/**
 * The busy time within `from` to `to`: the events that count as busy, cut to the window, joined
 * where they overlap or touch, sorted by start. An empty window has no busy time.
 */
export function freeBusy(
  events: readonly AvailabilityEvent[],
  from: number,
  to: number,
): Interval[] {
  if (!(to > from)) return [];
  const parts: Interval[] = [];
  for (const event of events) {
    if (!countsAsBusy(event)) continue;
    const start = Math.max(event.start, from);
    const end = Math.min(event.end, to);
    if (end > start) parts.push({ start, end });
  }
  return merged(parts);
}

/** ISO weekday of a date given as UTC midnight. */
function isoWeekday(day: number): number {
  return new Date(day).getUTCDay() || 7;
}

/**
 * The working time within `from` to `to`, in `zone`, joined where it touches (a day that ends at
 * 24:00 and the next that starts at 00:00). Without working hours, the whole window. Days with
 * times only and no weekdays count every weekday. A wall-clock time that does not exist on the day
 * of a clock change moves forward by the change; one that happens twice is the first one
 * (`localInstant`).
 */
export function workingWindows(
  from: number,
  to: number,
  hours: WorkingHours | null,
  zone: string,
): Interval[] {
  if (!(to > from)) return [];
  if (hours === null) return [{ start: from, end: to }];
  const days = new Set(hours.days.length > 0 ? hours.days : [1, 2, 3, 4, 5, 6, 7]);
  const windows: Interval[] = [];
  const last = localDate(zone, to - 1);
  for (let day = localDate(zone, from); day <= last; day += DAY_MS) {
    if (!days.has(isoWeekday(day))) continue;
    const start = Math.max(localInstant(zone, day, hours.start), from);
    const end = Math.min(localInstant(zone, day, hours.end), to);
    if (end > start) windows.push({ start, end });
  }
  return merged(windows);
}

/**
 * The free time within `from` to `to`: the working time that no busy event covers, as gaps of at
 * least `durationMinutes`, sorted by start. A gap is the whole free stretch, not one slot of the
 * duration, so a caller can place a meeting anywhere inside it.
 */
export function findFreeTime(
  events: readonly AvailabilityEvent[],
  from: number,
  to: number,
  durationMinutes: number,
  hours: WorkingHours | null,
  zone: string,
): Interval[] {
  const busy = freeBusy(events, from, to);
  const minimum = Math.max(1, durationMinutes * MINUTE_MS);
  const free: Interval[] = [];
  let next = 0;
  for (const window of workingWindows(from, to, hours, zone)) {
    // Busy intervals are sorted and disjoint: skip those that end before this window.
    while (next < busy.length && (busy[next] as Interval).end <= window.start) next++;
    let cursor = window.start;
    for (let index = next; index < busy.length; index++) {
      const interval = busy[index] as Interval;
      if (interval.start >= window.end) break;
      if (interval.start - cursor >= minimum) free.push({ start: cursor, end: interval.start });
      cursor = Math.max(cursor, interval.end);
    }
    if (window.end - cursor >= minimum) free.push({ start: cursor, end: window.end });
  }
  return free;
}

/** Working hours from checked arguments: times as "HH:MM" ("24:00" for the end of the day). */
export function workingHoursOf(input: {
  days?: readonly number[] | undefined;
  start?: string | undefined;
  end?: string | undefined;
}): WorkingHours | null {
  if (input.days === undefined && input.start === undefined && input.end === undefined) return null;
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  return {
    days: input.days ?? [],
    ...(input.start === undefined || input.end === undefined
      ? WHOLE_DAY
      : { start: minutes(input.start), end: minutes(input.end) }),
  };
}
