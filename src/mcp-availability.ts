import * as z from "zod/mini";
import {
  findFreeTime as freeTimeIn,
  freeBusy as busyIn,
  workingHoursOf,
  type AvailabilityEvent,
  type Interval,
} from "./availability";
import {
  filterList,
  localIso,
  MAX_FILTER_ITEMS,
  MAX_FILTER_LENGTH,
  MAX_WINDOW_DAYS,
  readCalendar,
  windowArgumentsProblem,
  windowOf,
} from "./mcp-events";
import {
  availabilityView,
  MAX_AVAILABILITY_INTERVALS,
  readEventSources,
  type EventReadError,
  type FreeBusyAnswer,
  type FreeTimeAnswer,
} from "./read-model";
import { accountSync } from "./durable";
import { canonicalTimeZone, END_OF_DAY, isTimeZone, TIME_OF_DAY } from "./sync/working-hours";
import { carrier } from "./telemetry";

/**
 * The tools `get_free_busy` and `find_free_time`: when the user is busy, and where a meeting of a
 * given length fits, across all source calendars of all connected accounts. They read as
 * `list_events` does, through each account's `AccountSync` and its short source cache, and never
 * call a provider themselves. The busy and free stretches are times only: no title, location or
 * attendee. Only `errors` names a calendar, the one that could not be read. The account's
 * instance sends only the times of its events (`readEventTimes`). Declined events and events
 * shown as free do not count as busy (`availabilityView`, `countsAsBusy`).
 */

export const MIN_DURATION_MINUTES = 5;
export const MAX_DURATION_MINUTES = 480;

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

const windowFields = {
  start: z.optional(z.string().check(z.maxLength(40))),
  end: z.optional(z.string().check(z.maxLength(40))),
  timeZone: z.optional(z.string().check(z.maxLength(64))),
  accounts: z.optional(filterList),
  calendars: z.optional(filterList),
};

export const freeBusyInput = z.strictObject(windowFields);
export type FreeBusyInput = z.infer<typeof freeBusyInput>;

export const freeTimeInput = z.strictObject({
  ...windowFields,
  durationMinutes: z.int().check(z.gte(MIN_DURATION_MINUTES), z.lte(MAX_DURATION_MINUTES)),
  workStart: z.optional(z.string().check(z.maxLength(5))),
  workEnd: z.optional(z.string().check(z.maxLength(5))),
  workDays: z.optional(z.array(z.enum(WEEKDAYS)).check(z.maxLength(WEEKDAYS.length))),
});
export type FreeTimeInput = z.infer<typeof freeTimeInput>;

const WINDOW_PROPERTIES = {
  start: {
    type: "string",
    maxLength: 40,
    description:
      "Start of the window: a date (YYYY-MM-DD, midnight in timeZone) or a date and time with an offset. Default: today 00:00 in timeZone.",
  },
  end: {
    type: "string",
    maxLength: 40,
    description: `End of the window, exclusive, in the same forms. Default: one day after start. At most ${MAX_WINDOW_DAYS} days after start.`,
  },
  timeZone: {
    type: "string",
    maxLength: 64,
    description:
      "IANA time zone for dates, working hours and the times in the answer, for example Europe/Vienna. Default: the zone of the user's working hours, else UTC.",
  },
  accounts: {
    type: "array",
    maxItems: MAX_FILTER_ITEMS,
    items: { type: "string", maxLength: MAX_FILTER_LENGTH },
    description: "Only these accounts, by ID or email address, as list_accounts names them.",
  },
  calendars: {
    type: "array",
    maxItems: MAX_FILTER_ITEMS,
    items: { type: "string", maxLength: MAX_FILTER_LENGTH },
    description: "Only these calendars, by name or ID.",
  },
} as const;

/**
 * `inputSchema` of `get_free_busy`, written out as for `list_events`: no `z.toJSONSchema` in the
 * Worker. A test fails if it and `freeBusyInput` differ.
 */
export const FREE_BUSY_INPUT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: WINDOW_PROPERTIES,
  additionalProperties: false,
} as const;

/** `inputSchema` of `find_free_time`. A test fails if it and `freeTimeInput` differ. */
export const FREE_TIME_INPUT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: {
    ...WINDOW_PROPERTIES,
    durationMinutes: {
      type: "integer",
      minimum: MIN_DURATION_MINUTES,
      maximum: MAX_DURATION_MINUTES,
      description: "The length of the meeting in minutes. Each free stretch is at least this long.",
    },
    workStart: {
      type: "string",
      maxLength: 5,
      description:
        "Start of the working hours in timeZone, HH:MM. Together with workEnd. Without both, free time can lie at any hour.",
    },
    workEnd: {
      type: "string",
      maxLength: 5,
      description: "End of the working hours in timeZone, HH:MM, or 24:00. After workStart.",
    },
    workDays: {
      type: "array",
      maxItems: WEEKDAYS.length,
      items: { type: "string", enum: WEEKDAYS },
      description: "Only these weekdays, for example mon to fri. Default: every day.",
    },
  },
  required: ["durationMinutes"],
  additionalProperties: false,
} as const;

/** Why the arguments of a call were refused. The API turns it into a tool error or a 400. */
export type AvailabilityProblem =
  | "freeBusyArguments"
  | "freeTimeArguments"
  | "duration"
  | "workingHours"
  | "time"
  | "zone"
  | "window";

export function parseFreeBusyInput(
  raw: unknown,
): { ok: FreeBusyInput } | { problem: AvailabilityProblem } {
  const parsed = freeBusyInput.safeParse(raw);
  if (!parsed.success) return { problem: "freeBusyArguments" };
  const problem = windowArgumentsProblem(parsed.data);
  return problem ? { problem } : { ok: parsed.data };
}

export function parseFreeTimeInput(
  raw: unknown,
): { ok: FreeTimeInput } | { problem: AvailabilityProblem } {
  const parsed = freeTimeInput.safeParse(raw);
  if (!parsed.success) {
    const fields = new Set(parsed.error.issues.map((issue) => issue.path[0]));
    if (fields.size === 1 && fields.has("durationMinutes")) return { problem: "duration" };
    if ([...fields].every((field) => field === "workDays")) return { problem: "workingHours" };
    return { problem: "freeTimeArguments" };
  }
  const input = parsed.data;
  const { workStart, workEnd } = input;
  if (
    (workStart === undefined) !== (workEnd === undefined) ||
    (workStart !== undefined && !TIME_OF_DAY.test(workStart)) ||
    (workEnd !== undefined && !END_OF_DAY.test(workEnd)) ||
    (workStart !== undefined && workEnd !== undefined && workEnd <= workStart) ||
    new Set(input.workDays).size !== (input.workDays?.length ?? 0)
  ) {
    return { problem: "workingHours" };
  }
  const problem = windowArgumentsProblem(input);
  return problem ? { problem } : { ok: input };
}

type Busy = {
  zone: string;
  window: { start: number; end: number };
  events: AvailabilityEvent[];
  errors: EventReadError[];
  calendarsTruncated: boolean;
};

/**
 * The availability view of every event in the window, from all source calendars that the filters
 * name. `db` is the counting database of the call; the reads through the Durable Objects cost no
 * D1 rows.
 */
async function readAvailability(
  env: Env,
  userId: string,
  input: FreeBusyInput,
  now: number,
  tool: "get_free_busy" | "find_free_time",
): Promise<Busy | { problem: AvailabilityProblem }> {
  const { sources, truncated, workTimeZone } = await readEventSources(env.DB, userId, input);
  const zone = canonicalTimeZone(
    input.timeZone ?? (workTimeZone && isTimeZone(workTimeZone) ? workTimeZone : "UTC"),
  );
  const window = windowOf(input, zone, now);
  if ("problem" in window) return window;
  const range = { start: new Date(window.start), end: new Date(window.end) };
  // Instances of different accounts read in parallel; each sends the times of its events only.
  const reads = await Promise.all(
    sources.map((source) =>
      readCalendar(source, tool, () =>
        accountSync(env, source.accountId).readEventTimes(source.remoteId, range, carrier()),
      ),
    ),
  );
  const events: AvailabilityEvent[] = [];
  const errors: EventReadError[] = [];
  for (const read of reads) {
    if ("error" in read) {
      errors.push(read.error);
      continue;
    }
    for (const event of read.events) {
      const view = availabilityView(event, zone);
      if (view) events.push(view);
    }
  }
  return { zone, window, events, errors, calendarsTruncated: truncated };
}

function intervalViews(zone: string, intervals: readonly Interval[]) {
  return intervals.slice(0, MAX_AVAILABILITY_INTERVALS).map((interval) => ({
    start: localIso(zone, interval.start),
    end: localIso(zone, interval.end),
  }));
}

/** Run `get_free_busy` for a user with checked input. */
export async function getFreeBusy(
  env: Env,
  userId: string,
  input: FreeBusyInput,
  now = Date.now(),
): Promise<{ ok: FreeBusyAnswer } | { problem: AvailabilityProblem }> {
  const read = await readAvailability(env, userId, input, now, "get_free_busy");
  if ("problem" in read) return read;
  const busy = busyIn(read.events, read.window.start, read.window.end);
  return {
    ok: {
      start: localIso(read.zone, read.window.start),
      end: localIso(read.zone, read.window.end),
      timeZone: read.zone,
      busy: intervalViews(read.zone, busy),
      errors: read.errors,
      truncated: busy.length > MAX_AVAILABILITY_INTERVALS,
      calendarsTruncated: read.calendarsTruncated,
    },
  };
}

/** Run `find_free_time` for a user with checked input. */
export async function findFreeTime(
  env: Env,
  userId: string,
  input: FreeTimeInput,
  now = Date.now(),
): Promise<{ ok: FreeTimeAnswer } | { problem: AvailabilityProblem }> {
  const read = await readAvailability(env, userId, input, now, "find_free_time");
  if ("problem" in read) return read;
  const hours = workingHoursOf({
    days: input.workDays?.map((day) => WEEKDAYS.indexOf(day) + 1),
    start: input.workStart,
    end: input.workEnd,
  });
  const free = freeTimeIn(
    read.events,
    read.window.start,
    read.window.end,
    input.durationMinutes,
    hours,
    read.zone,
  );
  return {
    ok: {
      start: localIso(read.zone, read.window.start),
      end: localIso(read.zone, read.window.end),
      timeZone: read.zone,
      durationMinutes: input.durationMinutes,
      free: intervalViews(read.zone, free),
      errors: read.errors,
      truncated: free.length > MAX_AVAILABILITY_INTERVALS,
      calendarsTruncated: read.calendarsTruncated,
    },
  };
}
