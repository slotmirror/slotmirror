import * as z from "zod/mini";
import type { CallError } from "./api/errors";
import { recordAudit, type AuditKind } from "./audit";
import { accountSync } from "./durable";
import { decodeEventId, encodeEventId, MAX_EVENT_ID_LENGTH } from "./event-id";
import type { EventWriteOutcome, EventWriteRequest } from "./event-write-ledger";
import { instantOf } from "./mcp-events";
import type { EventChanges, EventFields, EventSpan } from "./providers/event-write";
import {
  acceptsEventWrites,
  ownedCalendar,
  type CreateEventAnswer,
  type DeleteEventAnswer,
  type OwnedCalendar,
  type UpdateEventAnswer,
} from "./read-model";
import { canonicalTimeZone, isTimeZone } from "./sync/working-hours";
import { carrier } from "./telemetry";
import type { CurrentUser } from "./users";

/**
 * The tools that write events: `create_event`, `update_event` and `delete_event`. They exist only
 * with MCP_EVENTS_WRITE_ENABLED=1 and for a credential with `events:write`. Each handler checks its
 * arguments before any query. Then it checks, in D1, that the calendar belongs to the user and that
 * its owner opened it for writes on the Calendars page. An update or a delete takes the calendar
 * from the event ID, whose MAC binds it to the event: so a Graph call, which addresses the event
 * without its calendar, still writes only where the calendar check passed.
 *
 * The provider call runs in the account's `AccountSync` instance (`writeEvent`), which holds the
 * tokens, the replay records and the queue of provider calls. No handler calls a provider itself.
 *
 * The audit log gets the calendar's slotmirror ID, the operation and, for a write with times, the
 * times. Never a title, a location or a body.
 */

/** The longest event that a call writes. A longer one is almost always a wrong end. */
export const MAX_WRITE_SPAN_DAYS = 31;
/** How far back and ahead a write may reach, from now. */
const MAX_PAST_DAYS = 366;
const MAX_FUTURE_DAYS = 2 * 366;
const MAX_TITLE_LENGTH = 255;
const MAX_LOCATION_LENGTH = 255;
/** Plain text. The REST body limit of 32 KB holds the longest write, also with JSON escapes. */
const MAX_BODY_LENGTH = 2_000;
const MAX_CALENDAR_ID_LENGTH = 64;
const DAY_MS = 86_400_000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Why the arguments of a write were refused. The routes turn it into `invalid_arguments`. */
export type EventWriteProblem =
  | "createArguments"
  | "updateArguments"
  | "deleteArguments"
  | "writeTimes"
  | "writeSpan"
  | "noChanges";

const requestId = z.string().check(z.minLength(8), z.maxLength(64), z.regex(/^[A-Za-z0-9_-]+$/));
const eventId = z.string().check(z.minLength(1), z.maxLength(MAX_EVENT_ID_LENGTH));
const title = z.string().check(z.minLength(1), z.maxLength(MAX_TITLE_LENGTH));
const location = z.string().check(z.maxLength(MAX_LOCATION_LENGTH));
const body = z.string().check(z.maxLength(MAX_BODY_LENGTH));
const time = z.string().check(z.maxLength(40));
const timeZone = z.string().check(z.maxLength(64));
const showAs = z.enum(["free", "tentative", "busy", "oof", "workingElsewhere"]);

export const createEventInput = z.strictObject({
  calendarId: z.string().check(z.minLength(1), z.maxLength(MAX_CALENDAR_ID_LENGTH)),
  title,
  start: time,
  end: time,
  timeZone: z.optional(timeZone),
  location: z.optional(location),
  body: z.optional(body),
  showAs: z.optional(showAs),
  private: z.optional(z.boolean()),
  requestId,
});

export const updateEventInput = z.strictObject({
  eventId,
  title: z.optional(title),
  start: z.optional(time),
  end: z.optional(time),
  timeZone: z.optional(timeZone),
  location: z.optional(location),
  body: z.optional(body),
  showAs: z.optional(showAs),
  private: z.optional(z.boolean()),
  requestId: z.optional(requestId),
});

export const deleteEventInput = z.strictObject({
  eventId,
  requestId: z.optional(requestId),
});

const SCHEMA = "https://json-schema.org/draft/2020-12/schema";
const REQUEST_ID_SCHEMA = {
  type: "string",
  minLength: 8,
  maxLength: 64,
  pattern: "^[A-Za-z0-9_-]+$",
} as const;
const TIME_DESCRIPTION =
  "A date and time with its offset, such as 2026-12-15T09:00:00+01:00, or a date (YYYY-MM-DD) for an all-day event. Start and end take the same form; the end is exclusive.";
const FIELDS = {
  title: { type: "string", minLength: 1, maxLength: MAX_TITLE_LENGTH, description: "The title." },
  start: { type: "string", maxLength: 40, description: TIME_DESCRIPTION },
  end: { type: "string", maxLength: 40, description: TIME_DESCRIPTION },
  timeZone: {
    type: "string",
    maxLength: 64,
    description:
      "IANA time zone that the calendar shows a timed event in, such as Europe/Vienna. Google keeps it; Outlook stores the time in UTC. Not for all-day events.",
  },
  location: { type: "string", maxLength: MAX_LOCATION_LENGTH, description: "The location." },
  body: { type: "string", maxLength: MAX_BODY_LENGTH, description: "The description, plain text." },
  showAs: {
    type: "string",
    enum: ["free", "tentative", "busy", "oof", "workingElsewhere"],
    description: "How the event shows in free/busy. Google knows only busy and free.",
  },
  private: { type: "boolean", description: "Mark the event private." },
} as const;

/**
 * The `inputSchema` of each tool, written out for the same reason as the output schemas: no
 * `z.toJSONSchema` in the Worker. A test fails if they and the `zod/mini` inputs differ.
 */
export const CREATE_EVENT_INPUT_SCHEMA = {
  $schema: SCHEMA,
  type: "object",
  properties: {
    calendarId: {
      type: "string",
      minLength: 1,
      maxLength: MAX_CALENDAR_ID_LENGTH,
      description:
        "The ID of a calendar, as list_calendars names it. Its owner must have opened it for event writes on the Calendars page.",
    },
    ...FIELDS,
    showAs: { ...FIELDS.showAs, description: `${FIELDS.showAs.description} Default: busy.` },
    private: { ...FIELDS.private, description: `${FIELDS.private.description} Default: false.` },
    requestId: {
      ...REQUEST_ID_SCHEMA,
      description:
        "A new random value per event, such as a UUID. A retry with the same value and the same arguments within 24 hours returns the first answer and writes nothing.",
    },
  },
  required: ["calendarId", "title", "start", "end", "requestId"],
  additionalProperties: false,
} as const;

export const UPDATE_EVENT_INPUT_SCHEMA = {
  $schema: SCHEMA,
  type: "object",
  properties: {
    eventId: {
      type: "string",
      minLength: 1,
      maxLength: MAX_EVENT_ID_LENGTH,
      description: "The eventId of an event, as list_events or create_event returned it.",
    },
    ...FIELDS,
    start: { ...FIELDS.start, description: `${TIME_DESCRIPTION} Start and end change together.` },
    end: { ...FIELDS.end, description: `${TIME_DESCRIPTION} Start and end change together.` },
    requestId: {
      ...REQUEST_ID_SCHEMA,
      description:
        "Optional. A retry with the same value and the same arguments within 24 hours returns the first answer and writes nothing.",
    },
  },
  required: ["eventId"],
  additionalProperties: false,
} as const;

export const DELETE_EVENT_INPUT_SCHEMA = {
  $schema: SCHEMA,
  type: "object",
  properties: {
    eventId: UPDATE_EVENT_INPUT_SCHEMA.properties.eventId,
    requestId: UPDATE_EVENT_INPUT_SCHEMA.properties.requestId,
  },
  required: ["eventId"],
  additionalProperties: false,
} as const;

type CreateEventInput = z.infer<typeof createEventInput>;
type UpdateEventInput = z.infer<typeof updateEventInput>;
type DeleteEventInput = z.infer<typeof deleteEventInput>;
type Parsed<T> = { ok: T } | { problem: EventWriteProblem };
type Outcome<T> = { data: T } | { error: CallError };

/**
 * The times of a write, or the problem. Two dates make an all-day event; two times with offsets a
 * timed one, stored in UTC. The span must be positive, at most `MAX_WRITE_SPAN_DAYS`, and start
 * within a year back and two years ahead of `now`.
 */
export function spanOf(
  input: { start: string; end: string; timeZone?: string },
  now: number,
): { ok: EventSpan } | { problem: "writeTimes" | "writeSpan" } {
  const allDay = DATE.test(input.start);
  if (allDay !== DATE.test(input.end)) return { problem: "writeTimes" };
  if (allDay && input.timeZone !== undefined) return { problem: "writeTimes" };
  if (input.timeZone !== undefined && !isTimeZone(input.timeZone)) return { problem: "writeTimes" };
  const start = instantOf(input.start, "UTC");
  const end = instantOf(input.end, "UTC");
  if (Number.isNaN(start) || Number.isNaN(end)) return { problem: "writeTimes" };
  if (end <= start || end - start > MAX_WRITE_SPAN_DAYS * DAY_MS) return { problem: "writeSpan" };
  if (start < now - MAX_PAST_DAYS * DAY_MS || start > now + MAX_FUTURE_DAYS * DAY_MS) {
    return { problem: "writeSpan" };
  }
  if (allDay) return { ok: { start: input.start, end: input.end, allDay } };
  return {
    ok: {
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      allDay,
      ...(input.timeZone === undefined ? {} : { timeZone: canonicalTimeZone(input.timeZone) }),
    },
  };
}

export function parseCreateEventInput(
  raw: unknown,
  now = Date.now(),
): Parsed<{ input: CreateEventInput; fields: EventFields }> {
  const parsed = createEventInput.safeParse(raw ?? {});
  if (!parsed.success) return { problem: "createArguments" };
  const input = parsed.data;
  const span = spanOf(input, now);
  if ("problem" in span) return span;
  return {
    ok: {
      input,
      fields: {
        subject: input.title,
        ...span.ok,
        location: input.location ?? "",
        body: input.body ?? "",
        showAs: input.showAs ?? "busy",
        isPrivate: input.private ?? false,
      },
    },
  };
}

export function parseUpdateEventInput(
  raw: unknown,
  now = Date.now(),
): Parsed<{ input: UpdateEventInput; changes: EventChanges }> {
  const parsed = updateEventInput.safeParse(raw ?? {});
  if (!parsed.success) return { problem: "updateArguments" };
  const input = parsed.data;
  const changes: EventChanges = {};
  if (input.start !== undefined || input.end !== undefined) {
    if (input.start === undefined || input.end === undefined) return { problem: "writeTimes" };
    const span = spanOf({ start: input.start, end: input.end, timeZone: input.timeZone }, now);
    if ("problem" in span) return span;
    changes.times = span.ok;
  } else if (input.timeZone !== undefined) {
    // A zone is part of the times; alone it changes nothing that the call could check.
    return { problem: "writeTimes" };
  }
  if (input.title !== undefined) changes.subject = input.title;
  if (input.location !== undefined) changes.location = input.location;
  if (input.body !== undefined) changes.body = input.body;
  if (input.showAs !== undefined) changes.showAs = input.showAs;
  if (input.private !== undefined) changes.isPrivate = input.private;
  if (Object.keys(changes).length === 0) return { problem: "noChanges" };
  return { ok: { input, changes } };
}

export function parseDeleteEventInput(raw: unknown): Parsed<DeleteEventInput> {
  const parsed = deleteEventInput.safeParse(raw ?? {});
  return parsed.success ? { ok: parsed.data } : { problem: "deleteArguments" };
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The key of a request: the user and the caller's `requestId`, so that users never share one. */
function requestKeyOf(userId: string, id: string | undefined): Promise<string> | undefined {
  return id === undefined ? undefined : sha256Hex(`${userId}\u0000${id}`);
}

/**
 * The hash of what a call asks for: the operation and its arguments as parsed, without the
 * `requestId`. A retry that sends the same arguments in another order hashes the same.
 */
function inputHashOf(operation: string, input: Record<string, unknown>): Promise<string> {
  const { requestId: _, ...rest } = input;
  const sorted = Object.fromEntries(Object.entries(rest).sort(([a], [b]) => a.localeCompare(b)));
  return sha256Hex(JSON.stringify([operation, sorted]));
}

/**
 * The calendar if the user may write events into it now, or why not. A calendar of another user is
 * not found, so that an ID tells nothing about other users.
 */
async function writableCalendar(
  env: Env,
  user: CurrentUser,
  calendarId: string,
  missing: "event" | "calendar",
): Promise<{ ok: OwnedCalendar } | { error: CallError }> {
  const calendar = await ownedCalendar(env.DB, user.id, calendarId);
  if (!calendar) return { error: { code: "not_found", what: missing } };
  if (!acceptsEventWrites(calendar)) {
    return { error: { code: "forbidden", reason: "calendarClosed" } };
  }
  if (calendar.needsReconnect) return { error: { code: "conflict", reason: "reconnect" } };
  return { ok: calendar };
}

/** The error of an outcome that wrote nothing. */
function outcomeError(outcome: Exclude<EventWriteOutcome, { done: unknown }>): CallError {
  if ("refused" in outcome) {
    return outcome.refused === "not_found"
      ? { code: "not_found", what: "event" }
      : { code: "conflict", reason: outcome.refused };
  }
  if ("conflict" in outcome) {
    return {
      code: "conflict",
      reason: outcome.conflict === "reused" ? "request_reused" : "request_running",
    };
  }
  if ("limit" in outcome) return { code: "limit", limit: "eventWrites" };
  if ("throttled" in outcome) {
    return {
      code: "limit",
      limit: "provider",
      retryAfterSeconds: Math.max(1, Math.ceil(outcome.throttled / 1000)),
    };
  }
  if ("reconnect" in outcome) return { code: "conflict", reason: "reconnect" };
  return { code: "failed" };
}

/** Audit a write that ran, or a refusal of the provider client. Replays and other errors write none. */
async function auditWrite(
  env: Env,
  user: CurrentUser,
  calendar: OwnedCalendar,
  operation: EventWriteRequest["write"]["kind"],
  outcome: EventWriteOutcome,
  times?: EventSpan,
): Promise<void> {
  const kind: AuditKind | null =
    "done" in outcome
      ? outcome.replayed
        ? null
        : ({ create: "event_created", update: "event_updated", delete: "event_deleted" } as const)[
            operation
          ]
      : "refused" in outcome
        ? "event_write_refused"
        : null;
  if (!kind) return;
  await recordAudit(env.DB, {
    orgId: user.orgId,
    userId: user.id,
    accountId: calendar.accountId,
    kind,
    detail: {
      calendarId: calendar.calendarId,
      ...(kind === "event_write_refused" && "refused" in outcome
        ? { operation, reason: outcome.refused }
        : {}),
      ...(times ? { start: times.start, end: times.end, allDay: times.allDay } : {}),
    },
  });
}

async function write(
  env: Env,
  user: CurrentUser,
  calendar: OwnedCalendar,
  request: Omit<EventWriteRequest, "userId" | "remoteCalendarId" | "mailbox">,
): Promise<EventWriteOutcome> {
  const outcome = await accountSync(env, calendar.accountId).writeEvent(
    { ...request, userId: user.id, remoteCalendarId: calendar.remoteId, mailbox: calendar.email },
    carrier(),
  );
  const times =
    request.write.kind === "create"
      ? request.write.fields
      : request.write.kind === "update"
        ? request.write.changes.times
        : undefined;
  await auditWrite(
    env,
    user,
    calendar,
    request.write.kind,
    outcome,
    times && { start: times.start, end: times.end, allDay: times.allDay },
  );
  return outcome;
}

export async function createEvent(
  env: Env,
  user: CurrentUser,
  parsed: { input: CreateEventInput; fields: EventFields },
): Promise<Outcome<CreateEventAnswer>> {
  const { input, fields } = parsed;
  const target = await writableCalendar(env, user, input.calendarId, "calendar");
  if ("error" in target) return target;
  const outcome = await write(env, user, target.ok, {
    requestKey: await requestKeyOf(user.id, input.requestId),
    input: await inputHashOf("create_event", input),
    write: { kind: "create", fields },
  });
  if (!("done" in outcome)) return { error: outcomeError(outcome) };
  if (!("providerEventId" in outcome.done)) return { error: { code: "failed" } };
  const ref = { calendarId: target.ok.calendarId, providerEventId: outcome.done.providerEventId };
  return {
    data: {
      eventId: await encodeEventId(env.SESSION_SECRET, user.id, ref),
      calendarId: ref.calendarId,
      replayed: outcome.replayed,
    },
  };
}

/** The calendar and provider ID of an event ID that was issued to this user, or not found. */
async function eventTarget(
  env: Env,
  user: CurrentUser,
  id: string,
): Promise<{ ok: { calendar: OwnedCalendar; providerEventId: string } } | { error: CallError }> {
  const ref = await decodeEventId(env.SESSION_SECRET, user.id, id);
  if (!ref) return { error: { code: "not_found", what: "event" } };
  const target = await writableCalendar(env, user, ref.calendarId, "event");
  if ("error" in target) return target;
  return { ok: { calendar: target.ok, providerEventId: ref.providerEventId } };
}

export async function updateEvent(
  env: Env,
  user: CurrentUser,
  parsed: { input: UpdateEventInput; changes: EventChanges },
): Promise<Outcome<UpdateEventAnswer>> {
  const { input, changes } = parsed;
  const target = await eventTarget(env, user, input.eventId);
  if ("error" in target) return target;
  const { calendar, providerEventId } = target.ok;
  const outcome = await write(env, user, calendar, {
    requestKey: await requestKeyOf(user.id, input.requestId),
    input: await inputHashOf("update_event", input),
    write: { kind: "update", providerEventId, changes },
  });
  if (!("done" in outcome)) return { error: outcomeError(outcome) };
  // A provider may answer an update with another ID; the answer names the one that works now.
  const written =
    "providerEventId" in outcome.done ? outcome.done.providerEventId : providerEventId;
  return {
    data: {
      eventId:
        written === providerEventId
          ? input.eventId
          : await encodeEventId(env.SESSION_SECRET, user.id, {
              calendarId: calendar.calendarId,
              providerEventId: written,
            }),
      replayed: outcome.replayed,
    },
  };
}

export async function deleteEvent(
  env: Env,
  user: CurrentUser,
  input: DeleteEventInput,
): Promise<Outcome<DeleteEventAnswer>> {
  const target = await eventTarget(env, user, input.eventId);
  if ("error" in target) return target;
  const { calendar, providerEventId } = target.ok;
  const outcome = await write(env, user, calendar, {
    requestKey: await requestKeyOf(user.id, input.requestId),
    input: await inputHashOf("delete_event", input),
    write: { kind: "delete", providerEventId },
  });
  if (!("done" in outcome)) return { error: outcomeError(outcome) };
  return { data: { eventId: input.eventId, deleted: true, replayed: outcome.replayed } };
}
