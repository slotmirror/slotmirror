import * as z from "zod/mini";
import {
  fromGoogleEvent,
  googleEventFields,
  googleEventMarker,
  googleSourceEvent,
  hasGoogleMarker,
  parseGoogleEvent,
  toGoogleBlock,
} from "../sync/google-events";
import {
  EMPTY_BATCH_RESULT,
  errorReason,
  parseRetryAfter,
  providerErrorMessage,
  summarizeBatch,
  type BatchResult,
} from "../sync/throttle";
import { parseEach } from "../schema-issues";
import { ProviderApiError } from "./provider-error";
import {
  assertWritable,
  EventWriteRefused,
  providerIdempotencyKey,
  type EventChanges,
  type EventFields,
  type EventSpan,
  type OwnBlockCheck,
  refuseOwnBlock,
  type WrittenEvent,
} from "./event-write";
import { cleanupWindow } from "../sync/rules";
import {
  blockStatusOf,
  type ExistingBlock,
  type SourceEvent,
  type SyncAction,
} from "../sync/types";
import type {
  CalendarClient,
  CalendarInfo,
  ChangeFeed,
  SourceFields,
  TimeWindow,
  Watch,
} from "./calendar-client";
import {
  BATCH_TIMEOUT_MS,
  CALL_TIMEOUT_MS,
  providerFetch,
  TIMEOUT_REASON,
  TIMEOUT_STATUS,
} from "./provider-fetch";

const API = "https://www.googleapis.com/calendar/v3";
const BATCH_URL = "https://www.googleapis.com/batch/calendar/v3";

/** One entry of the calendar list. Each is parsed on its own; see `parseEach`. */
const calendarListEntrySchema = z.object({
  id: z.string(),
  summary: z.string(),
  summaryOverride: z.optional(z.string()),
  accessRole: z.string(),
  primary: z.optional(z.boolean()),
});

const calendarListSchema = z.object({
  items: z.array(z.unknown()),
  nextPageToken: z.optional(z.string()),
});

const channelSchema = z.object({
  id: z.string(),
  resourceId: z.string(),
  /** Unix milliseconds as a string. */
  expiration: z.string(),
});

const changePageSchema = z.object({
  items: z.optional(z.array(z.object({ id: z.string() }))),
  nextPageToken: z.optional(z.string()),
  nextSyncToken: z.optional(z.string()),
});

const eventsPageSchema = z.object({
  items: z.optional(z.array(z.unknown())),
  nextPageToken: z.optional(z.string()),
});

/** The answer of a create or an update: the event, of which only the ID is read. */
const writtenSchema = z.object({ id: z.string() });

/** What the guard of a write reads of an existing event. No title, place or description. */
const writeTargetSchema = z.object({
  id: z.string(),
  status: z.optional(z.string()),
  recurrence: z.optional(z.array(z.string())),
  attendees: z.optional(z.array(z.object({ self: z.optional(z.boolean()) }))),
  /** Google left the attendees out of the answer: the guard cannot see who they are. */
  attendeesOmitted: z.optional(z.boolean()),
  extendedProperties: z.optional(
    z.object({ private: z.optional(z.record(z.string(), z.string())) }),
  ),
});

/** `fields` of that read. */
const WRITE_TARGET_FIELDS =
  "id,status,recurrence,attendees(self),attendeesOmitted,extendedProperties/private";

/** What a create reads of the event that already holds its ID. */
const existingSchema = z.object({ id: z.string(), status: z.optional(z.string()) });

/** Writes of a user's event notify nobody; V1 writes no attendees anyway. */
const NO_UPDATES = "sendUpdates=none";

export class GoogleApiError extends ProviderApiError {
  constructor(status: number, message: string, retryAfterMs?: number, reason?: string) {
    super("google", status, message, retryAfterMs, reason);
  }
}

/** Minimal Google Calendar client on plain `fetch`, for one access token. */
export class GoogleCalendar implements CalendarClient {
  /** Google accepts up to 1000 calls in one batch and recommends staying at or below 50. */
  readonly batchLimit = 50;

  constructor(
    private readonly accessToken: string,
    /** Called for every read request, so for every page; see `calendarClient`. */
    private readonly onRead: () => void = () => {},
  ) {}

  async listCalendars(): Promise<CalendarInfo[]> {
    const calendars: CalendarInfo[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({ maxResults: "250", minAccessRole: "reader" });
      if (pageToken) params.set("pageToken", pageToken);
      const page = calendarListSchema.parse(
        await this.get(`${API}/users/me/calendarList?${params.toString()}`),
      );
      for (const item of parseEach(page.items, calendarListEntrySchema, "calendar")) {
        calendars.push({
          id: item.id,
          name: item.summaryOverride ?? item.summary,
          canEdit: item.accessRole === "owner" || item.accessRole === "writer",
          isDefault: item.primary ?? false,
          owned: item.accessRole === "owner",
        });
      }
      pageToken = page.nextPageToken;
    } while (pageToken);
    return calendars;
  }

  async sourceEvents(
    calendarId: string,
    window: TimeWindow,
    options: SourceFields = {},
  ): Promise<SourceEvent[]> {
    const events: SourceEvent[] = [];
    const { withBody = false } = options;
    for (const raw of await this.listEvents(calendarId, window, withBody)) {
      const event = fromGoogleEvent(raw);
      if (event) events.push(event);
    }
    return events;
  }

  async existingBlocks(
    calendarId: string,
    window: TimeWindow,
    ruleTags: readonly string[],
  ): Promise<ExistingBlock[]> {
    return (await this.allBlocks(calendarId, window)).filter((block) =>
      ruleTags.includes(block.ruleTag),
    );
  }

  async allBlocks(calendarId: string, window: TimeWindow): Promise<ExistingBlock[]> {
    const blocks: ExistingBlock[] = [];
    for (const raw of await this.listEvents(calendarId, window, false)) {
      const event = parseGoogleEvent(raw);
      const marker = googleEventMarker(event);
      const source = googleSourceEvent(event);
      if (!marker || !source) continue;
      blocks.push({
        targetId: event.id,
        ...marker,
        start: source.start,
        end: source.end,
        allDay: source.allDay,
        status: blockStatusOf(source.showAs),
      });
    }
    return blocks;
  }

  async applyBatch(
    calendarId: string,
    ruleTag: string,
    actions: SyncAction[],
  ): Promise<BatchResult> {
    if (actions.length === 0) return EMPTY_BATCH_RESULT;
    if (actions.length > this.batchLimit) throw new Error("Batch too large");
    const boundary = `batch_${crypto.randomUUID()}`;
    const path = `/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`;
    const parts = actions.map((action, index) => {
      const request =
        action.kind === "create"
          ? httpPart("POST", path, toGoogleBlock(action.block, ruleTag))
          : action.kind === "update"
            ? httpPart(
                "PATCH",
                `${path}/${encodeURIComponent(action.targetId)}`,
                toGoogleBlock(action.block, ruleTag, { update: true }),
              )
            : httpPart("DELETE", `${path}/${encodeURIComponent(action.targetId)}`);
      return `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <item${index}>\r\n\r\n${request}\r\n`;
    });
    const response = await googleFetch(
      BATCH_URL,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": `multipart/mixed; boundary=${boundary}`,
        },
        body: `${parts.join("")}--${boundary}--\r\n`,
      },
      "batch",
      BATCH_TIMEOUT_MS,
    );
    if (!response.ok) throw await googleError(response, "batch");
    // The body is multipart, which `text()` warns about; decode the bytes instead.
    const statuses = parseBatchStatuses(
      new TextDecoder().decode(await response.arrayBuffer()),
      response.headers.get("content-type") ?? "",
    );
    const writtenIds = actions.flatMap((action, index) => {
      const item = statuses.get(index);
      if (!item || item.status >= 300) return [];
      if (action.kind !== "create") return [action.targetId];
      return item.id === undefined ? [] : [item.id];
    });
    return {
      ...summarizeBatch(actions, (index) => statuses.get(index) ?? { status: undefined }),
      writtenIds,
    };
  }

  async watch(calendarId: string, url: string, token: string, expiresAt: number): Promise<Watch> {
    const response = await googleFetch(
      `${API}/calendars/${encodeURIComponent(calendarId)}/events/watch`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: crypto.randomUUID(),
          type: "web_hook",
          address: url,
          token,
          expiration: expiresAt,
        }),
      },
      "watch",
    );
    if (!response.ok) throw await googleError(response, "watch");
    const body = channelSchema.parse(await response.json());
    return { id: body.id, resourceId: body.resourceId, expiresAt: Number(body.expiration) };
  }

  /** Google channels cannot be extended. */
  renew(): Promise<Watch | null> {
    return Promise.resolve(null);
  }

  async unwatch(watch: Watch): Promise<void> {
    const response = await googleFetch(
      `${API}/channels/stop`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id: watch.id, resourceId: watch.resourceId }),
      },
      "stop",
    );
    if (!response.ok && response.status !== 404) throw await googleError(response, "stop");
  }

  /**
   * With a token, the IDs of the events changed since then, deleted ones included. Without a token,
   * or if Google expired it (410), one listing of the events from today on yields a first token.
   * Reads IDs only, no content.
   */
  async changesSince(calendarId: string, syncToken: string | null): Promise<ChangeFeed> {
    if (syncToken) {
      try {
        return await this.changeFeed(calendarId, { syncToken });
      } catch (error) {
        if (!(error instanceof GoogleApiError && error.status === 410)) throw error;
      }
    }
    // Google may keep the filter for later reads; no rule window starts before today.
    const first = await this.changeFeed(calendarId, {
      timeMin: cleanupWindow().start.toISOString(),
    });
    return { ids: null, syncToken: first.syncToken };
  }

  /** All pages of one events.list for an incremental sync, and the token on its last page. */
  private async changeFeed(
    calendarId: string,
    filter: { syncToken: string } | { timeMin: string },
  ): Promise<{ ids: string[]; syncToken: string }> {
    const ids: string[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        ...filter,
        // Google needs the same parameters with and without a token, and showDeleted with one.
        showDeleted: "true",
        maxResults: "2500",
        fields: "nextPageToken,nextSyncToken,items(id)",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const page = changePageSchema.parse(
        await this.get(
          `${API}/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
        ),
      );
      ids.push(...(page.items ?? []).map((item) => item.id));
      if (page.nextSyncToken) return { ids, syncToken: page.nextSyncToken };
      pageToken = page.nextPageToken;
    } while (pageToken);
    throw new Error("Google listed no sync token");
  }

  /**
   * Create a single event in the calendar. Its ID derives from `idempotencyKey`, so that a create that
   * timed out and is sent again meets the first event: Google answers 409 and the first event stands.
   * Google does not promise to detect every duplicate ID at creation, so the caller keeps its own
   * record of the request as well.
   *
   * On a 409 the client reads the event under this calendar's path. Only an event that this
   * calendar holds and that is not cancelled counts as the first create. A deleted event keeps its
   * ID at Google, so a repeat after a delete is refused, not reported as written.
   */
  async createEvent(
    calendarId: string,
    fields: EventFields,
    idempotencyKey: string,
  ): Promise<WrittenEvent> {
    const id = await providerIdempotencyKey(idempotencyKey);
    const response = await googleFetch(
      `${API}/calendars/${encodeURIComponent(calendarId)}/events?${NO_UPDATES}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id, ...toGoogleEvent(fields) }),
      },
      "create",
    );
    if (response.status === 409) {
      const reason = errorReason(await response.json().catch(() => null));
      if (reason === undefined || reason === "duplicate") return this.firstCreate(calendarId, id);
      throw new GoogleApiError(
        409,
        providerErrorMessage("Google", "create", 409, reason),
        undefined,
        reason,
      );
    }
    if (!response.ok) throw await googleError(response, "create");
    return { id: writtenSchema.parse(await response.json()).id };
  }

  /** Change a single event or one occurrence, after the guard of `readWriteTarget`. */
  async updateEvent(
    calendarId: string,
    eventId: string,
    changes: EventChanges,
    isOwnBlock: OwnBlockCheck,
  ): Promise<WrittenEvent> {
    await this.readWriteTarget(calendarId, eventId, isOwnBlock);
    const response = await googleFetch(
      `${this.eventUrl(calendarId, eventId)}?${NO_UPDATES}`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(googleEventChanges(changes)),
      },
      "update",
    );
    if (response.status === 404 || response.status === 410) {
      throw new EventWriteRefused("not_found");
    }
    if (!response.ok) throw await googleError(response, "update");
    return { id: writtenSchema.parse(await response.json()).id };
  }

  /**
   * Delete a single event or one occurrence, after the guard of `readWriteTarget`. An event that is
   * gone between the guard and the delete counts as deleted.
   */
  async deleteEvent(calendarId: string, eventId: string, isOwnBlock: OwnBlockCheck): Promise<void> {
    await this.readWriteTarget(calendarId, eventId, isOwnBlock);
    const response = await googleFetch(
      `${this.eventUrl(calendarId, eventId)}?${NO_UPDATES}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${this.accessToken}` } },
      "delete",
    );
    if (!response.ok && response.status !== 404 && response.status !== 410) {
      throw await googleError(response, "delete");
    }
  }

  /**
   * Read the event that a write would change, and refuse a block, a series master, an event with
   * attendees and a cancelled one. An instance of a series has `recurringEventId` and no
   * `recurrence`; only the series itself has `recurrence`. A block is known from `isOwnBlock` before
   * the read, and from its marker after it.
   */
  private async readWriteTarget(
    calendarId: string,
    eventId: string,
    isOwnBlock: OwnBlockCheck,
  ): Promise<void> {
    await refuseOwnBlock(isOwnBlock, eventId);
    const params = new URLSearchParams({ fields: WRITE_TARGET_FIELDS });
    let raw: unknown;
    try {
      raw = await this.get(`${this.eventUrl(calendarId, eventId)}?${params.toString()}`);
    } catch (error) {
      if (error instanceof GoogleApiError && (error.status === 404 || error.status === 410)) {
        throw new EventWriteRefused("not_found");
      }
      throw error;
    }
    const event = writeTargetSchema.parse(raw);
    assertWritable({
      cancelled: event.status === "cancelled",
      isBlock: hasGoogleMarker(event.extendedProperties?.private),
      isSeriesMaster: (event.recurrence ?? []).length > 0,
      hasOtherAttendees:
        event.attendeesOmitted === true ||
        (event.attendees ?? []).some((attendee) => attendee.self !== true),
    });
  }

  /** The event of an earlier create with ID `id` in this calendar; see `createEvent`. */
  private async firstCreate(calendarId: string, id: string): Promise<WrittenEvent> {
    const params = new URLSearchParams({ fields: "id,status" });
    let raw: unknown;
    try {
      raw = await this.get(`${this.eventUrl(calendarId, id)}?${params.toString()}`);
    } catch (error) {
      if (error instanceof GoogleApiError && (error.status === 404 || error.status === 410)) {
        throw new EventWriteRefused("not_found");
      }
      throw error;
    }
    const event = existingSchema.parse(raw);
    if (event.status === "cancelled") throw new EventWriteRefused("cancelled");
    return { id: event.id };
  }

  private eventUrl(calendarId: string, eventId: string): string {
    return `${API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;
  }

  private async listEvents(
    calendarId: string,
    window: TimeWindow,
    withBody: boolean,
  ): Promise<unknown[]> {
    const items: unknown[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        timeMin: window.start.toISOString(),
        timeMax: window.end.toISOString(),
        singleEvents: "true",
        showDeleted: "false",
        maxResults: "2500",
        fields: googleEventFields(withBody),
      });
      if (pageToken) params.set("pageToken", pageToken);
      const page = eventsPageSchema.parse(
        await this.get(
          `${API}/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
        ),
      );
      items.push(...(page.items ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return items;
  }

  private async get(url: string): Promise<unknown> {
    this.onRead();
    const response = await googleFetch(
      url,
      { headers: { Authorization: `Bearer ${this.accessToken}` } },
      "GET",
    );
    if (!response.ok) throw await googleError(response, "GET");
    return response.json();
  }
}

/** `providerFetch` for Google. A timeout is a GoogleApiError, in the message format of the others. */
function googleFetch(
  url: string,
  init: RequestInit,
  what: string,
  timeoutMs = CALL_TIMEOUT_MS,
): Promise<Response> {
  return providerFetch(
    url,
    init,
    timeoutMs,
    () =>
      new GoogleApiError(
        TIMEOUT_STATUS,
        providerErrorMessage("Google", what, TIMEOUT_STATUS, TIMEOUT_REASON),
        undefined,
        TIMEOUT_REASON,
      ),
  );
}

async function googleError(response: Response, what: string): Promise<GoogleApiError> {
  const reason = errorReason(await response.json().catch(() => null));
  return new GoogleApiError(
    response.status,
    providerErrorMessage("Google", what, response.status, reason),
    parseRetryAfter(response.headers.get("Retry-After")),
    reason,
  );
}

function httpPart(method: string, path: string, body?: unknown): string {
  return body === undefined
    ? `${method} ${path} HTTP/1.1\r\n\r\n`
    : `${method} ${path} HTTP/1.1\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(body)}`;
}

interface BatchItem {
  status: number;
  reason?: string;
  /** The event ID from the body of a successful request. */
  id?: string;
}

/**
 * Status, error reason and event ID per request of a multipart batch response. Google answers each
 * part with `Content-ID: <response-itemN>`, an HTTP status line and a JSON body; the order of parts
 * is not guaranteed.
 */
export function parseBatchStatuses(body: string, contentType: string): Map<number, BatchItem> {
  const boundary = /boundary=("?)([^";]+)\1/.exec(contentType)?.[2];
  const statuses = new Map<number, BatchItem>();
  if (!boundary) return statuses;
  for (const part of body.split(`--${boundary}`)) {
    const index = /Content-ID:\s*<response-item(\d+)>/i.exec(part)?.[1];
    const status = Number(/HTTP\/1\.1\s+(\d{3})/.exec(part)?.[1] ?? Number.NaN);
    if (index === undefined || Number.isNaN(status)) continue;
    const item: BatchItem = { status };
    if (status >= 400) {
      const reason = errorReason(partJson(part));
      if (reason) item.reason = reason;
    } else if (status < 300) {
      const id = (partJson(part) as { id?: unknown } | null)?.id;
      if (typeof id === "string") item.id = id;
    }
    statuses.set(Number(index), item);
  }
  return statuses;
}

/** The JSON body of one batch part, or null. */
function partJson(part: string): unknown {
  const start = part.indexOf("{");
  if (start < 0) return null;
  try {
    return JSON.parse(part.slice(start, part.lastIndexOf("}") + 1));
  } catch {
    return null;
  }
}

/**
 * Start, end and zone of an event write. With `update`, the body is for a PATCH, which merges
 * `start` and `end` into the stored event: nulls remove the field of the other kind, as in
 * `toGoogleBlock`.
 */
function googleTimes(times: EventSpan, { update = false } = {}) {
  const time = (value: string) =>
    times.allDay
      ? { date: value, ...(update ? { dateTime: null, timeZone: null } : {}) }
      : { dateTime: value, timeZone: times.timeZone ?? "UTC", ...(update ? { date: null } : {}) };
  return { start: time(times.start), end: time(times.end) };
}

/** Google has no tentative or out of office for a plain event; anything but free blocks time. */
const transparencyOf = (showAs: EventFields["showAs"]) =>
  showAs === "free" ? "transparent" : "opaque";

const visibilityOf = (isPrivate: boolean) => (isPrivate ? "private" : "default");

/**
 * Google event body for a user's event. No attendees, so that no invitation goes out, and no
 * recurrence, so that it is a single event. Reminders stay at the calendar default.
 */
export function toGoogleEvent(fields: EventFields) {
  return {
    summary: fields.subject,
    location: fields.location,
    description: fields.body,
    ...googleTimes(fields),
    transparency: transparencyOf(fields.showAs),
    visibility: visibilityOf(fields.isPrivate),
  };
}

/** Google PATCH body for the changes of an update: only the fields that change. */
export function googleEventChanges(changes: EventChanges) {
  return {
    ...(changes.subject === undefined ? {} : { summary: changes.subject }),
    ...(changes.times === undefined ? {} : googleTimes(changes.times, { update: true })),
    ...(changes.showAs === undefined ? {} : { transparency: transparencyOf(changes.showAs) }),
    ...(changes.isPrivate === undefined ? {} : { visibility: visibilityOf(changes.isPrivate) }),
    ...(changes.location === undefined ? {} : { location: changes.location }),
    ...(changes.body === undefined ? {} : { description: changes.body }),
  };
}
