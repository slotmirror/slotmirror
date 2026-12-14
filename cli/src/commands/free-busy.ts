import type { OptionSpecs, OptionValues } from "../args.ts";
import type { FindFreeTimeParameters, GetFreeBusyParameters } from "../client/index.ts";
import { plain, shortTime, table } from "../table.ts";
import { defineCommand, list, string, type Output } from "./command.ts";

/** The options that both commands share: the window and the calendars to read. */
const WINDOW_OPTIONS = {
  from: {
    type: "string",
    value: "DATE",
    description: "Start: YYYY-MM-DD or a date and time with an offset. Default: today",
  },
  to: {
    type: "string",
    value: "DATE",
    description: "End, exclusive, in the same forms. Default: one day after --from",
  },
  calendar: {
    type: "string",
    multiple: true,
    value: "CALENDAR",
    description: "Only calendars with this name or ID. Repeat for more",
  },
  account: {
    type: "string",
    multiple: true,
    value: "ID",
    description: "Only this account, by ID or address. Repeat for more",
  },
  "time-zone": {
    type: "string",
    value: "ZONE",
    description: "IANA zone for dates, working hours and times, for example Europe/Vienna",
  },
} as const satisfies OptionSpecs;

/**
 * What to add when the API refuses a free/busy call. Each text holds for every cause of its code:
 * the API answers 404 also when the whole API is off, and 403 also when an admin turned it off
 * for members.
 */
const REFUSALS = {
  forbidden: "The token may lack the free/busy grant, or an admin turned the API off for members.",
  not_found: "Free and busy times may be off on this deployment.",
} as const;

/** The query parameters that both resources take. The API checks every value. */
function windowParameters(values: OptionValues): GetFreeBusyParameters {
  const parameters: GetFreeBusyParameters = {};
  const start = string(values["from"]);
  const end = string(values["to"]);
  const timeZone = string(values["time-zone"]);
  const accounts = list(values["account"]);
  const calendars = list(values["calendar"]);
  if (start !== undefined) parameters.start = start;
  if (end !== undefined) parameters.end = end;
  if (timeZone !== undefined) parameters.timeZone = timeZone;
  if (accounts !== undefined) parameters.accounts = accounts;
  if (calendars !== undefined) parameters.calendars = calendars;
  return parameters;
}

/**
 * The query parameters of `/free-time`. The client types `durationMinutes` as a number and writes
 * every value into the query with `String`. The CLI passes `--duration` as typed, so that the API
 * alone decides what a valid duration is. Without `--duration` the parameter is absent, and the
 * API refuses the call with its own text.
 */
export function freeTimeParameters(values: OptionValues): FindFreeTimeParameters {
  const duration = string(values["duration"]);
  const parameters = {
    ...windowParameters(values),
    ...(duration === undefined ? {} : { durationMinutes: duration }),
  } as unknown as FindFreeTimeParameters;
  const workStart = string(values["work-start"]);
  const workEnd = string(values["work-end"]);
  const workDays = list(values["work-day"]);
  if (workStart !== undefined) parameters.workStart = workStart;
  if (workEnd !== undefined) parameters.workEnd = workEnd;
  if (workDays !== undefined) parameters.workDays = workDays as FindFreeTimeParameters["workDays"];
  return parameters;
}

/** The notes that both answers can carry: calendars not read, and lists cut short. */
function notes(answer: {
  errors: { accountId: string; calendar: string; code: string; retryAfterSeconds?: number }[];
  truncated: boolean;
  calendarsTruncated: boolean;
}): string[] {
  const lines = answer.errors.map((error) => {
    const wait =
      error.retryAfterSeconds === undefined ? "" : `, retry in ${error.retryAfterSeconds} s`;
    return `Not read: calendar "${plain(error.calendar)}" of account ${error.accountId}: ${error.code}${wait}.`;
  });
  if (answer.truncated) lines.push("The answer lists the first times only; more exist.");
  if (answer.calendarsTruncated) lines.push("Only the first calendars were read.");
  return lines;
}

function timesOutput(header: string, empty: string, times: { start: string; end: string }[]) {
  const rows = times.map((time) => [shortTime(time.start), shortTime(time.end)]);
  return [header, ...(rows.length === 0 ? [empty] : table(["START", "END"], rows))];
}

export const freeBusy = defineCommand({
  name: "freebusy",
  summary: "Busy times of all source calendars in a window, without titles",
  options: WINDOW_OPTIONS,
  refusals: REFUSALS,
  call: (client, values) => client.getFreeBusy(windowParameters(values)),
  render: (answer): Output => ({
    lines: timesOutput(
      `Busy from ${answer.start} to ${answer.end} (${answer.timeZone})`,
      "No busy time.",
      answer.busy,
    ),
    notes: notes(answer),
  }),
});

export const freeTime = defineCommand({
  name: "free-time",
  summary: "Free stretches of at least a given length in a window",
  options: {
    duration: {
      type: "string",
      value: "MINUTES",
      description: "Length of the meeting in minutes, 5 to 480. Required",
    },
    ...WINDOW_OPTIONS,
    "work-start": {
      type: "string",
      value: "HH:MM",
      description: "Start of the working hours in --time-zone. Needs --work-end",
    },
    "work-end": {
      type: "string",
      value: "HH:MM",
      description: "End of the working hours, after --work-start; 24:00 is allowed",
    },
    "work-day": {
      type: "string",
      multiple: true,
      value: "DAY",
      description: "Only this weekday: mon to sun. Repeat for more. Default: every day",
    },
  },
  refusals: REFUSALS,
  call: (client, values) => client.findFreeTime(freeTimeParameters(values)),
  render: (answer): Output => ({
    lines: timesOutput(
      `Free time of at least ${answer.durationMinutes} minutes from ${answer.start} to ${answer.end} (${answer.timeZone})`,
      "No free time.",
      answer.free,
    ),
    notes: notes(answer),
  }),
});
