import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EventWriteRefused,
  providerIdempotencyKey,
  type EventFields,
} from "../src/providers/event-write";
import { GoogleApiError, GoogleCalendar } from "../src/providers/google-calendar";
import { throttleDelayMs } from "../src/sync/throttle";
import { providerCalls, type ProviderCall } from "./provider-calls";

const API = "https://www.googleapis.com/calendar/v3";
const TITLE = "Secret board meeting";
const BODY = "Agenda: layoffs";

const FIELDS: EventFields = {
  subject: TITLE,
  start: "2026-12-15T09:00:00.000Z",
  end: "2026-12-15T10:30:00.000Z",
  allDay: false,
  timeZone: "Europe/Vienna",
  location: "Room 4",
  body: BODY,
  showAs: "tentative",
  isPrivate: false,
};

/** A Google event as the guard reads it; `overrides` change it. */
const stored = (overrides: Record<string, unknown> = {}) => ({
  id: "ev1",
  status: "confirmed",
  ...overrides,
});

const writes = (calls: ProviderCall[]) => calls.filter((call) => call.method !== "GET");

/** The recent writes of an account whose rules wrote no blocks. */
const NO_BLOCKS = () => false;

const DUPLICATE = () =>
  Response.json({ error: { errors: [{ reason: "duplicate" }] } }, { status: 409 });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Google createEvent", () => {
  it("inserts a single event with an ID from the key, without notifications", async () => {
    const calls = providerCalls((call) => Response.json({ id: (call.body as { id: string }).id }));
    const id = await providerIdempotencyKey("user\u0000r1");

    const written = await new GoogleCalendar("token").createEvent(
      "me@example.com",
      FIELDS,
      "user\u0000r1",
    );

    expect(written).toEqual({ id });
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    const [call] = calls;
    expect(call?.method).toBe("POST");
    expect(call?.url).toBe(`${API}/calendars/me%40example.com/events?sendUpdates=none`);
    expect(call?.headers.authorization).toBe("Bearer token");
    expect(call?.body).toEqual({
      id,
      summary: TITLE,
      location: "Room 4",
      description: BODY,
      start: { dateTime: "2026-12-15T09:00:00.000Z", timeZone: "Europe/Vienna" },
      end: { dateTime: "2026-12-15T10:30:00.000Z", timeZone: "Europe/Vienna" },
      // Google has no tentative for a plain event; it blocks the time.
      transparency: "opaque",
      visibility: "default",
    });
  });

  it("writes an all-day event as dates, a free one as transparent and a private one as private", async () => {
    const calls = providerCalls(() => Response.json({ id: "x" }));
    const fields: EventFields = {
      ...FIELDS,
      start: "2026-12-15",
      end: "2026-12-16",
      allDay: true,
      showAs: "free",
      isPrivate: true,
    };

    await new GoogleCalendar("token").createEvent("cal", fields, "k");

    expect(calls[0]?.body).toMatchObject({
      start: { date: "2026-12-15" },
      end: { date: "2026-12-16" },
      transparency: "transparent",
      visibility: "private",
    });
  });

  it("returns the first event when a repeated create meets its ID in this calendar", async () => {
    const id = await providerIdempotencyKey("k");
    const calls = providerCalls((call) =>
      call.method === "GET" ? Response.json({ id, status: "confirmed" }) : DUPLICATE(),
    );

    const written = await new GoogleCalendar("token").createEvent("cal/1", FIELDS, "k");

    expect(written).toEqual({ id });
    expect(calls.map((call) => call.method)).toEqual(["POST", "GET"]);
    const read = new URL(calls[1]?.url ?? "");
    expect(read.pathname).toBe(`/calendar/v3/calendars/cal%2F1/events/${id}`);
    expect(read.searchParams.get("fields")).toBe("id,status");
  });

  it("refuses a repeated create whose first event was deleted or is not in the calendar", async () => {
    for (const [answer, code] of [
      [() => Response.json({ id: "x", status: "cancelled" }), "cancelled"],
      [
        () => Response.json({ error: { errors: [{ reason: "notFound" }] } }, { status: 404 }),
        "not_found",
      ],
      [
        () => Response.json({ error: { errors: [{ reason: "deleted" }] } }, { status: 410 }),
        "not_found",
      ],
    ] as const) {
      vi.restoreAllMocks();
      providerCalls((call) => (call.method === "GET" ? answer() : DUPLICATE()));

      await expect(
        new GoogleCalendar("token").createEvent("cal", FIELDS, "k"),
      ).rejects.toMatchObject({ code });
    }
  });

  it("throws on a 409 of another reason", async () => {
    providerCalls(() =>
      Response.json({ error: { errors: [{ reason: "conflict" }] } }, { status: 409 }),
    );

    await expect(
      new GoogleCalendar("token").createEvent("cal", FIELDS, "k"),
    ).rejects.toBeInstanceOf(GoogleApiError);
  });

  it("treats rateLimitExceeded as throttling and quotaExceeded as a failure", async () => {
    providerCalls(() =>
      Response.json({ error: { errors: [{ reason: "rateLimitExceeded" }] } }, { status: 403 }),
    );
    const throttled = await new GoogleCalendar("token")
      .createEvent("cal", FIELDS, "k")
      .catch((caught: unknown) => caught);
    expect(throttled).toMatchObject({ status: 403, reason: "rateLimitExceeded" });
    expect(throttleDelayMs(throttled)).toBe(30_000);

    vi.restoreAllMocks();
    providerCalls(() =>
      Response.json({ error: { errors: [{ reason: "quotaExceeded" }] } }, { status: 403 }),
    );
    const refused = await new GoogleCalendar("token")
      .createEvent("cal", FIELDS, "k")
      .catch((caught: unknown) => caught);
    expect(refused).toMatchObject({ status: 403, reason: "quotaExceeded" });
    expect(throttleDelayMs(refused)).toBeNull();
  });

  it("keeps title and body out of the error when the write fails", async () => {
    providerCalls(() =>
      Response.json(
        { error: { errors: [{ reason: "invalid", message: `${TITLE} ${BODY}` }] } },
        { status: 400 },
      ),
    );

    const error = await new GoogleCalendar("token")
      .createEvent("cal", FIELDS, "k")
      .catch((caught: unknown) => caught);

    expect((error as Error).message).toBe("Google create failed: 400 invalid");
  });
});

describe("Google updateEvent", () => {
  it("reads the event, then patches only the changed fields without notifications", async () => {
    const calls = providerCalls((call) =>
      call.method === "GET" ? Response.json(stored()) : Response.json({ id: "ev1" }),
    );

    const written = await new GoogleCalendar("token").updateEvent(
      "cal",
      "ev1",
      {
        location: "",
        times: {
          start: "2026-12-16T08:00:00.000Z",
          end: "2026-12-16T09:00:00.000Z",
          allDay: false,
        },
      },
      NO_BLOCKS,
    );

    expect(written).toEqual({ id: "ev1" });
    const read = new URL(calls[0]?.url ?? "");
    expect(read.pathname).toBe("/calendar/v3/calendars/cal/events/ev1");
    expect(read.searchParams.get("fields")).toBe(
      "id,status,recurrence,attendees(self),attendeesOmitted,extendedProperties/private",
    );
    expect(calls[1]?.method).toBe("PATCH");
    expect(calls[1]?.url).toBe(`${API}/calendars/cal/events/ev1?sendUpdates=none`);
    // PATCH merges start and end; the null removes the date of an event that was all-day.
    expect(calls[1]?.body).toEqual({
      location: "",
      start: { dateTime: "2026-12-16T08:00:00.000Z", timeZone: "UTC", date: null },
      end: { dateTime: "2026-12-16T09:00:00.000Z", timeZone: "UTC", date: null },
    });
  });

  it("changes one instance of a series, and an event whose only attendee is the account", async () => {
    for (const event of [
      stored({ recurringEventId: "series1" }),
      stored({ attendees: [{ self: true }] }),
    ]) {
      vi.restoreAllMocks();
      const calls = providerCalls((call) =>
        call.method === "GET" ? Response.json(event) : Response.json({ id: "ev1" }),
      );

      await new GoogleCalendar("token").updateEvent("cal", "ev1", { showAs: "free" }, NO_BLOCKS);

      expect(writes(calls).map((call) => call.body)).toEqual([{ transparency: "transparent" }]);
    }
  });

  it.each([
    [
      "a block with the current marker",
      { extendedProperties: { private: { slotmirrorMarker: "t.m.h" } } },
      "slotmirror_block",
    ],
    [
      "a block with the legacy marker",
      { extendedProperties: { private: { freebusySyncMarker: "t.m.h" } } },
      "slotmirror_block",
    ],
    ["a series", { recurrence: ["RRULE:FREQ=WEEKLY"] }, "series_master"],
    [
      "an event with another attendee",
      { attendees: [{ self: true }, { responseStatus: "needsAction" }] },
      "has_attendees",
    ],
    ["an event whose attendees Google left out", { attendeesOmitted: true }, "has_attendees"],
    ["a cancelled event", { status: "cancelled" }, "cancelled"],
  ])("refuses %s and writes nothing", async (_name, overrides, code) => {
    const calls = providerCalls(() => Response.json(stored(overrides)));

    const error = await new GoogleCalendar("token")
      .updateEvent("cal", "ev1", { subject: "x" }, NO_BLOCKS)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(EventWriteRefused);
    expect(error).toMatchObject({ code });
    expect(writes(calls)).toEqual([]);
  });

  it("refuses an event that the recent writes name, also without a marker", async () => {
    const calls = providerCalls((call) =>
      call.method === "GET" ? Response.json(stored()) : Response.json({ id: "ev1" }),
    );
    const isOwnBlock = (id: string) => id === "block1";
    const google = new GoogleCalendar("token");

    await expect(
      google.updateEvent("cal", "block1", { subject: "x" }, isOwnBlock),
    ).rejects.toMatchObject({ code: "slotmirror_block" });
    await expect(google.deleteEvent("cal", "block1", isOwnBlock)).rejects.toMatchObject({
      code: "slotmirror_block",
    });
    // Refused before any provider call, so a lost marker cannot matter.
    expect(calls).toEqual([]);

    // Control: an event that the mappings do not name goes through with the same answer.
    await google.deleteEvent("cal", "ev1", isOwnBlock);
    expect(writes(calls).map((call) => call.method)).toEqual(["DELETE"]);
  });

  it("answers not_found for an event that Google does not find", async () => {
    for (const status of [404, 410]) {
      vi.restoreAllMocks();
      providerCalls(() =>
        Response.json({ error: { errors: [{ reason: "notFound" }] } }, { status }),
      );

      await expect(
        new GoogleCalendar("token").updateEvent("cal", "ev1", { subject: "x" }, NO_BLOCKS),
      ).rejects.toMatchObject({ code: "not_found" });
    }
  });
});

describe("Google deleteEvent", () => {
  it("reads the event first, then deletes it without notifications", async () => {
    const calls = providerCalls((call) =>
      call.method === "GET" ? Response.json(stored()) : new Response(null, { status: 204 }),
    );

    await new GoogleCalendar("token").deleteEvent("cal", "ev1", NO_BLOCKS);

    expect(calls.map((call) => call.method)).toEqual(["GET", "DELETE"]);
    expect(calls[1]?.url).toBe(`${API}/calendars/cal/events/ev1?sendUpdates=none`);
  });

  it("refuses to delete a block", async () => {
    const calls = providerCalls(() =>
      Response.json(stored({ extendedProperties: { private: { slotmirrorMarker: "t.m.h" } } })),
    );

    await expect(
      new GoogleCalendar("token").deleteEvent("cal", "ev1", NO_BLOCKS),
    ).rejects.toMatchObject({
      code: "slotmirror_block",
    });
    expect(writes(calls)).toEqual([]);
  });

  it("counts an event that went away after the guard as deleted", async () => {
    providerCalls((call) =>
      call.method === "GET" ? Response.json(stored()) : new Response(null, { status: 410 }),
    );

    await expect(
      new GoogleCalendar("token").deleteEvent("cal", "ev1", NO_BLOCKS),
    ).resolves.toBeUndefined();
  });
});
