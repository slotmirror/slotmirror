import type { OptionSpecs, OptionValues } from "../args.ts";
import type { CreateEventBody, UpdateEventBody } from "../client/index.ts";
import { defineCommand, string, UsageError, type CommandContext } from "./command.ts";
import { bodyTextOf, EVENT_REFUSALS, REQUEST_ID_OPTION, requestIdOf } from "./write-support.ts";

/** The options that create and update share: what an event holds. */
const EVENT_OPTIONS = {
  title: { type: "string", value: "TEXT", description: "The title" },
  start: {
    type: "string",
    value: "DATE",
    description:
      "Start: a date and time with an offset, such as 2026-12-15T09:00:00+01:00, or a date for an all-day event",
  },
  end: {
    type: "string",
    value: "DATE",
    description: "End, exclusive, in the same form as --start. An all-day event takes two dates",
  },
  "time-zone": {
    type: "string",
    value: "ZONE",
    description: "IANA zone that the calendar shows a timed event in, for example Europe/Vienna",
  },
  location: { type: "string", value: "TEXT", description: "The location" },
  body: { type: "string", value: "TEXT", description: "The description, plain text" },
  "body-file": {
    type: "string",
    value: "PATH",
    description: "Read the description from this file, or from standard input for -",
  },
  "show-as": {
    type: "string",
    value: "STATE",
    description: "free, tentative, busy, oof or workingElsewhere. Google knows busy and free",
  },
} as const satisfies OptionSpecs;

/**
 * The fields that create and update share, from the options. The API checks every value; only
 * `showAs` is cast, because the client types it as the API's enum.
 */
async function eventFields(
  values: OptionValues,
  context: CommandContext,
): Promise<UpdateEventBody> {
  const fields: UpdateEventBody = {};
  const title = string(values["title"]);
  const start = string(values["start"]);
  const end = string(values["end"]);
  const timeZone = string(values["time-zone"]);
  const location = string(values["location"]);
  const showAs = string(values["show-as"]);
  const body = await bodyTextOf(values, context);
  if (title !== undefined) fields.title = title;
  if (start !== undefined) fields.start = start;
  if (end !== undefined) fields.end = end;
  if (timeZone !== undefined) fields.timeZone = timeZone;
  if (location !== undefined) fields.location = location;
  if (body !== undefined) fields.body = body;
  if (showAs !== undefined) fields.showAs = showAs as NonNullable<UpdateEventBody["showAs"]>;
  return fields;
}

function missing(values: OptionValues, names: readonly string[]): void {
  const absent = names.filter((name) => string(values[name]) === undefined);
  if (absent.length > 0) {
    throw new UsageError(`Missing ${absent.map((name) => `--${name}`).join(", ")}.`);
  }
}

export const eventsCreate = defineCommand({
  name: "events create",
  summary: "Create an event without attendees in a calendar that is open for writes (writes)",
  options: {
    calendar: {
      type: "string",
      value: "ID",
      description: "ID of the calendar, as `slotmirror calendars` shows it. Required",
    },
    ...EVENT_OPTIONS,
    private: { type: "boolean", description: "Mark the event private" },
    ...REQUEST_ID_OPTION,
  },
  refusals: EVENT_REFUSALS,
  call: async (client, values, context) => {
    missing(values, ["calendar", "title", "start", "end"]);
    const fields = await eventFields(values, context);
    const body: CreateEventBody = {
      calendarId: string(values["calendar"]) ?? "",
      title: fields.title ?? "",
      start: fields.start ?? "",
      end: fields.end ?? "",
      requestId: requestIdOf(values, context),
    };
    if (fields.timeZone !== undefined) body.timeZone = fields.timeZone;
    if (fields.location !== undefined) body.location = fields.location;
    if (fields.body !== undefined) body.body = fields.body;
    if (fields.showAs !== undefined) body.showAs = fields.showAs;
    if (values["private"] === true) body.private = true;
    return client.createEvent(body);
  },
  render: ({ eventId, calendarId, replayed }) => ({
    lines: [
      `Event ${eventId} ${replayed ? "was created by the first call with this request ID" : "created"} in calendar ${calendarId}.`,
    ],
    notes: [],
  }),
});

export const eventsUpdate = defineCommand({
  name: "events update",
  summary: "Change fields of an event; --start and --end change together (writes)",
  positionals: ["event-id"],
  options: {
    ...EVENT_OPTIONS,
    private: { type: "boolean", description: "Mark the event private" },
    "no-private": { type: "boolean", description: "Mark the event not private" },
    ...REQUEST_ID_OPTION,
  },
  refusals: EVENT_REFUSALS,
  call: async (client, values, context) => {
    if (values["private"] === true && values["no-private"] === true) {
      throw new UsageError("Use --private or --no-private, not both.");
    }
    const body = await eventFields(values, context);
    if (values["private"] === true) body.private = true;
    if (values["no-private"] === true) body.private = false;
    if (Object.keys(body).length === 0) {
      throw new UsageError("Nothing to change. Give at least one of the fields, such as --title.");
    }
    body.requestId = requestIdOf(values, context);
    return client.updateEvent(context.positionals[0] ?? "", body);
  },
  render: ({ eventId, replayed }) => ({
    lines: [
      `Event ${eventId} ${replayed ? "was changed by the first call with this request ID" : "changed"}.`,
    ],
    notes: [],
  }),
});

export const eventsDelete = defineCommand({
  name: "events delete",
  summary: "Delete an event, at once and without asking (writes)",
  positionals: ["event-id"],
  options: { ...REQUEST_ID_OPTION },
  refusals: EVENT_REFUSALS,
  call: (client, values, context) =>
    client.deleteEvent(context.positionals[0] ?? "", {
      requestId: requestIdOf(values, context),
    }),
  render: ({ eventId, replayed }) => ({
    lines: [
      `Event ${eventId} ${replayed ? "was deleted by the first call with this request ID" : "deleted"}.`,
    ],
    notes: [],
  }),
});
