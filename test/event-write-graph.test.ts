import { afterEach, describe, expect, it, vi } from "vitest";
import { EventWriteRefused, type EventFields } from "../src/providers/event-write";
import { GraphCalendar, GraphError } from "../src/providers/graph-calendar";
import { LEGACY_MARKER_PROPERTY_ID, MARKER_PROPERTY_ID } from "../src/sync/graph-events";
import { throttleDelayMs } from "../src/sync/throttle";
import { providerCalls, type ProviderCall } from "./provider-calls";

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
  showAs: "busy",
  isPrivate: true,
};

/** A Graph event as the guard reads it; `overrides` change it. */
function stored(overrides: Record<string, unknown> = {}) {
  return {
    id: "ev1",
    type: "singleInstance",
    start: { dateTime: "2026-12-15T09:00:00.0000000", timeZone: "UTC" },
    end: { dateTime: "2026-12-15T10:00:00.0000000", timeZone: "UTC" },
    isAllDay: false,
    isCancelled: false,
    attendees: [],
    ...overrides,
  };
}

const marked = (id: string) => ({ singleValueExtendedProperties: [{ id, value: "tag.m.h" }] });

const writes = (calls: ProviderCall[]) => calls.filter((call) => call.method !== "GET");

/** The recent writes of an account whose rules wrote no blocks. */
const NO_BLOCKS = () => false;

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Graph createEvent", () => {
  it("posts a single event without attendees or recurrence into the calendar", async () => {
    const calls = providerCalls(() => Response.json({ id: "new1" }, { status: 201 }));

    const written = await new GraphCalendar("token").createEvent(
      "cal/1",
      FIELDS,
      "user\u0000r1",
      "UTC",
    );

    expect(written).toEqual({ id: "new1" });
    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call?.method).toBe("POST");
    expect(call?.url).toBe("https://graph.microsoft.com/v1.0/me/calendars/cal%2F1/events");
    expect(call?.headers.authorization).toBe("Bearer token");
    expect(call?.body).toEqual({
      subject: TITLE,
      start: { dateTime: "2026-12-15T09:00:00", timeZone: "UTC" },
      end: { dateTime: "2026-12-15T10:30:00", timeZone: "UTC" },
      isAllDay: false,
      showAs: "busy",
      sensitivity: "private",
      location: { displayName: "Room 4" },
      body: { contentType: "text", content: BODY },
      transactionId: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it("sends the same transaction ID for the same key, and another for another key", async () => {
    const calls = providerCalls(() => Response.json({ id: "new1" }, { status: 201 }));
    const graph = new GraphCalendar("token");

    await graph.createEvent("cal", FIELDS, "user\u0000r1", "UTC");
    await graph.createEvent("cal", FIELDS, "user\u0000r1", "UTC");
    await graph.createEvent("cal", FIELDS, "user\u0000r2", "UTC");

    const ids = calls.map((call) => (call.body as { transactionId: string }).transactionId);
    expect(ids[0]).toBe(ids[1]);
    expect(ids[2]).not.toBe(ids[0]);
  });

  it("writes an all-day event from midnight to midnight in the mailbox zone", async () => {
    const calls = providerCalls(() => Response.json({ id: "new1" }, { status: 201 }));
    const allDay = { ...FIELDS, start: "2026-12-15", end: "2026-12-16", allDay: true };

    await new GraphCalendar("token").createEvent("cal", allDay, "k", "W. Europe Standard Time");

    expect(calls[0]?.body).toMatchObject({
      start: { dateTime: "2026-12-15T00:00:00", timeZone: "W. Europe Standard Time" },
      end: { dateTime: "2026-12-16T00:00:00", timeZone: "W. Europe Standard Time" },
      isAllDay: true,
    });
  });

  it("throws a throttled GraphError with the wait of Retry-After and makes no second call", async () => {
    for (const status of [429, 503]) {
      vi.restoreAllMocks();
      const calls = providerCalls(
        () =>
          new Response(JSON.stringify({ error: { code: "ApplicationThrottled" } }), {
            status,
            headers: { "Retry-After": "7" },
          }),
      );

      const error = await new GraphCalendar("token")
        .createEvent("cal", FIELDS, "k", "UTC")
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(GraphError);
      expect(error).toMatchObject({ status, retryAfterMs: 7000 });
      expect(throttleDelayMs(error)).toBe(7000);
      expect(calls).toHaveLength(1);
    }
  });

  it("keeps title and body out of the error and the console when the write fails", async () => {
    const console_ = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "error").mockImplementation(() => {}),
    ];
    // Graph echoes input in some error messages.
    providerCalls(() =>
      Response.json(
        { error: { code: "ErrorInvalidRequest", message: `Bad subject ${TITLE} ${BODY}` } },
        { status: 400 },
      ),
    );

    const error = await new GraphCalendar("token")
      .createEvent("cal", FIELDS, "k", "UTC")
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GraphError);
    expect((error as Error).message).toBe("Graph create failed: 400 ErrorInvalidRequest");
    const logged = JSON.stringify(console_.map((spy) => spy.mock.calls));
    expect(logged).not.toContain(TITLE);
    expect(logged).not.toContain(BODY);
  });
});

describe("Graph updateEvent", () => {
  it("reads the event with the marker and attendees, then patches only the changed fields", async () => {
    const calls = providerCalls((call) =>
      call.method === "GET" ? Response.json(stored()) : Response.json({ id: "ev1" }),
    );

    const written = await new GraphCalendar("token").updateEvent(
      "cal",
      "ev/1",
      {
        subject: "New title",
        times: { start: "2026-12-16", end: "2026-12-17", allDay: true },
      },
      NO_BLOCKS,
      "W. Europe Standard Time",
    );

    expect(written).toEqual({ id: "ev1" });
    expect(calls.map((call) => call.method)).toEqual(["GET", "PATCH"]);
    const read = new URL(calls[0]?.url ?? "");
    expect(read.pathname).toBe("/v1.0/me/events/ev%2F1");
    // Exactly the documented form of the marker read: no `$select` that could drop the expansion.
    expect([...read.searchParams.keys()]).toEqual(["$expand"]);
    expect(read.searchParams.get("$expand")).toContain(MARKER_PROPERTY_ID);
    expect(read.searchParams.get("$expand")).toContain(LEGACY_MARKER_PROPERTY_ID);
    expect(calls[1]?.url).toBe("https://graph.microsoft.com/v1.0/me/events/ev%2F1");
    expect(calls[1]?.body).toEqual({
      subject: "New title",
      start: { dateTime: "2026-12-16T00:00:00", timeZone: "W. Europe Standard Time" },
      end: { dateTime: "2026-12-17T00:00:00", timeZone: "W. Europe Standard Time" },
      isAllDay: true,
    });
  });

  it("changes one occurrence of a series", async () => {
    const calls = providerCalls((call) =>
      call.method === "GET"
        ? Response.json(stored({ type: "occurrence", seriesMasterId: "master" }))
        : Response.json({ id: "ev1" }),
    );

    await new GraphCalendar("token").updateEvent(
      "cal",
      "ev1",
      { isPrivate: false },
      NO_BLOCKS,
      "UTC",
    );

    expect(writes(calls).map((call) => call.body)).toEqual([{ sensitivity: "normal" }]);
  });

  it.each([
    ["a block with the current marker", marked(MARKER_PROPERTY_ID), "slotmirror_block"],
    ["a block with the legacy marker", marked(LEGACY_MARKER_PROPERTY_ID), "slotmirror_block"],
    ["a series master", { type: "seriesMaster" }, "series_master"],
    ["an event with attendees", { attendees: [{ emailAddress: {} }] }, "has_attendees"],
    ["a cancelled event", { isCancelled: true }, "cancelled"],
  ])("refuses %s and writes nothing", async (_name, overrides, code) => {
    const calls = providerCalls(() => Response.json(stored(overrides)));

    const error = await new GraphCalendar("token")
      .updateEvent("cal", "ev1", { subject: "x" }, NO_BLOCKS, "UTC")
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(EventWriteRefused);
    expect(error).toMatchObject({ code });
    expect(writes(calls)).toEqual([]);
  });

  describe("on the default properties of GET event", () => {
    /** The default properties that Graph documents for GET event, plus the marker expansion. */
    function defaults(overrides: Record<string, unknown> = {}, expansion = true) {
      return {
        "@odata.context": "https://graph.microsoft.com/v1.0/$metadata#users('u')/events/$entity",
        "@odata.etag": 'W/"abc"',
        id: "ev1",
        createdDateTime: "2026-12-01T08:00:00.0000000Z",
        lastModifiedDateTime: "2026-12-02T08:00:00.0000000Z",
        changeKey: "abc",
        categories: [],
        transactionId: null,
        originalStartTimeZone: "UTC",
        originalEndTimeZone: "UTC",
        iCalUId: "040000008200E00074C5B7101A82E008",
        reminderMinutesBeforeStart: 15,
        isReminderOn: true,
        hasAttachments: false,
        subject: "Planning",
        bodyPreview: "",
        importance: "normal",
        sensitivity: "normal",
        isAllDay: false,
        isCancelled: false,
        isOrganizer: true,
        responseRequested: true,
        seriesMasterId: null,
        showAs: "busy",
        type: "singleInstance",
        webLink: "https://outlook.office.com/owa/?itemid=ev1",
        isOnlineMeeting: false,
        recurrence: null,
        responseStatus: { response: "organizer", time: "0001-01-01T00:00:00Z" },
        body: { contentType: "html", content: "" },
        start: { dateTime: "2026-12-15T09:00:00.0000000", timeZone: "UTC" },
        end: { dateTime: "2026-12-15T10:00:00.0000000", timeZone: "UTC" },
        location: { displayName: "", locationType: "default" },
        locations: [],
        attendees: [],
        organizer: { emailAddress: { name: "Me", address: "me@example.com" } },
        ...(expansion ? { singleValueExtendedProperties: [] } : {}),
        ...overrides,
      };
    }

    const update = (answer: unknown) => {
      const calls = providerCalls((call) =>
        call.method === "GET" ? Response.json(answer) : Response.json({ id: "ev1" }),
      );
      const result = new GraphCalendar("token").updateEvent(
        "cal",
        "ev1",
        { subject: "x" },
        NO_BLOCKS,
        "UTC",
      );
      return { calls, result };
    };

    it("lets a plain single event through", async () => {
      const { calls, result } = update(defaults());
      await expect(result).resolves.toEqual({ id: "ev1" });
      expect(writes(calls)).toHaveLength(1);
    });

    it.each([
      [
        "a block with the current marker",
        defaults({ ...marked(MARKER_PROPERTY_ID) }),
        "slotmirror_block",
      ],
      [
        "a block with the legacy marker",
        defaults({ ...marked(LEGACY_MARKER_PROPERTY_ID) }),
        "slotmirror_block",
      ],
      ["a series master", defaults({ type: "seriesMaster" }), "series_master"],
      [
        "an event with attendees",
        defaults({ attendees: [{ type: "required", emailAddress: { address: "a@example.com" } }] }),
        "has_attendees",
      ],
      ["a cancelled event", defaults({ isCancelled: true }), "cancelled"],
    ])("refuses %s", async (_name, answer, code) => {
      const { calls, result } = update(answer);
      await expect(result).rejects.toMatchObject({ code });
      expect(writes(calls)).toEqual([]);
    });

    it("treats an answer without the marker expansion as not a block", async () => {
      // Today's behaviour: the guard reads the marker only from the expansion. If Graph drops it,
      // the event counts as not a block. The issuance rule, which gives no ID for a block, is the
      // main guard, and the recent writes of the rules catch a block before this read.
      const { calls, result } = update(defaults({}, false));
      await expect(result).resolves.toEqual({ id: "ev1" });
      expect(writes(calls)).toHaveLength(1);
    });
  });

  it("refuses an event that the recent writes name, also when Graph drops the marker", async () => {
    // The answer has no marker property, as if Graph dropped the expansion.
    const calls = providerCalls((call) =>
      call.method === "GET" ? Response.json(stored()) : Response.json({ id: "ev1" }),
    );
    const asked: string[] = [];
    const isOwnBlock = (id: string) => {
      asked.push(id);
      return Promise.resolve(id === "block1");
    };
    const graph = new GraphCalendar("token");

    await expect(
      graph.updateEvent("cal", "block1", { subject: "x" }, isOwnBlock, "UTC"),
    ).rejects.toMatchObject({ code: "slotmirror_block" });
    await expect(graph.deleteEvent("cal", "block1", isOwnBlock)).rejects.toMatchObject({
      code: "slotmirror_block",
    });
    // Refused before any provider call, so a lost marker cannot matter.
    expect(calls).toEqual([]);

    // Control: an event that the mappings do not name goes through with the same answer.
    await graph.deleteEvent("cal", "ev1", isOwnBlock);
    expect(asked).toEqual(["block1", "block1", "ev1"]);
    expect(writes(calls).map((call) => call.method)).toEqual(["DELETE"]);
  });

  it("answers not_found for an event that Graph does not find", async () => {
    providerCalls(() => Response.json({ error: { code: "ErrorItemNotFound" } }, { status: 404 }));

    await expect(
      new GraphCalendar("token").updateEvent("cal", "ev1", { subject: "x" }, NO_BLOCKS, "UTC"),
    ).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("Graph deleteEvent", () => {
  it("reads the event first, then deletes it", async () => {
    const calls = providerCalls((call) =>
      call.method === "GET" ? Response.json(stored()) : new Response(null, { status: 204 }),
    );

    await new GraphCalendar("token").deleteEvent("cal", "ev1", NO_BLOCKS);

    expect(calls.map((call) => [call.method, new URL(call.url).pathname])).toEqual([
      ["GET", "/v1.0/me/events/ev1"],
      ["DELETE", "/v1.0/me/events/ev1"],
    ]);
  });

  it("refuses to delete a block", async () => {
    const calls = providerCalls(() => Response.json(stored(marked(MARKER_PROPERTY_ID))));

    await expect(
      new GraphCalendar("token").deleteEvent("cal", "ev1", NO_BLOCKS),
    ).rejects.toMatchObject({
      code: "slotmirror_block",
    });
    expect(writes(calls)).toEqual([]);
  });

  it("counts an event that went away after the guard as deleted", async () => {
    providerCalls((call) =>
      call.method === "GET" ? Response.json(stored()) : new Response(null, { status: 404 }),
    );

    await expect(
      new GraphCalendar("token").deleteEvent("cal", "ev1", NO_BLOCKS),
    ).resolves.toBeUndefined();
  });
});
