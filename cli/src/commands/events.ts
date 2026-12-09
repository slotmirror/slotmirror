import type { OptionValues } from "../args.ts";
import type { ListEventsParameters } from "../client/index.ts";
import { orDash, plain, table } from "../table.ts";
import { defineCommand } from "./command.ts";

/** A time of the answer for the table: the date of an all-day event, else date and minutes. */
function shortTime(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : value.slice(0, 16).replace("T", " ");
}

const string = (value: OptionValues[string]): string | undefined =>
  typeof value === "string" ? value : undefined;

const list = (value: OptionValues[string]): string[] | undefined =>
  Array.isArray(value) ? value : undefined;

/** The query parameters of `/events` from the options. The API checks every value. */
export function eventParameters(values: OptionValues): ListEventsParameters {
  const parameters: ListEventsParameters = {};
  const start = string(values["from"]);
  const end = string(values["to"]);
  const timeZone = string(values["time-zone"]);
  const accounts = list(values["account"]);
  const calendars = list(values["calendar"]);
  const query = string(values["query"]);
  if (start !== undefined) parameters.start = start;
  if (end !== undefined) parameters.end = end;
  if (timeZone !== undefined) parameters.timeZone = timeZone;
  if (accounts !== undefined) parameters.accounts = accounts;
  if (calendars !== undefined) parameters.calendars = calendars;
  if (query !== undefined) parameters.query = query;
  if (values["include-mirrors"] === true) parameters.includeMirrors = true;
  return parameters;
}

export const events = defineCommand({
  name: "events",
  summary: "Events of the source calendars in a window, if the token may read them",
  options: {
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
      description: "IANA zone for dates and times, for example Europe/Vienna",
    },
    query: {
      type: "string",
      value: "TEXT",
      description: "Only events whose shown title or location contains this text",
    },
    "include-mirrors": {
      type: "boolean",
      description: "Also list the blocks that slotmirror wrote",
    },
  },
  call: (client, values) => client.listEvents(eventParameters(values)),
  render: (answer) => {
    const header = `Events from ${answer.start} to ${answer.end} (${answer.timeZone})`;
    const rows = answer.events.map((event) => [
      shortTime(event.start),
      shortTime(event.end),
      event.account,
      event.calendar,
      orDash(event.title),
      event.showAs,
      [
        event.private && "private",
        event.declined && "declined",
        event.recurring && "recurring",
        event.mirror && "mirror",
      ]
        .filter(Boolean)
        .join(", "),
    ]);
    const notes = answer.errors.map((error) => {
      const wait =
        error.retryAfterSeconds === undefined ? "" : `, retry in ${error.retryAfterSeconds} s`;
      return `Not read: calendar "${plain(error.calendar)}" of account ${error.accountId}: ${error.code}${wait}.`;
    });
    if (answer.truncated) notes.push("The answer lists the first events only; more exist.");
    if (answer.calendarsTruncated) notes.push("Only the first calendars were read.");
    return {
      lines: [
        header,
        ...(rows.length === 0
          ? ["No events."]
          : table(["START", "END", "ACCOUNT", "CALENDAR", "TITLE", "SHOW AS", "NOTES"], rows)),
      ],
      notes,
    };
  },
});
