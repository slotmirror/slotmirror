/**
 * The event writes of the API, end to end: REST and MCP, through the Worker, the account's
 * `AccountSync` instance and the real Graph client against a `fetch` spy that keeps a mailbox.
 */
import {
  createExecutionContext,
  runInDurableObject,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toJSONSchema } from "zod/mini";
import type { AccountSync } from "../src/account-sync";
import { createApiToken } from "../src/api-tokens";
import { EVENT_WRITES_PER_DAY } from "../src/config";
import { encodeEventId } from "../src/event-id";
import {
  EVENT_WRITES_KEY,
  WRITE_RECORD_KEPT_MS,
  WRITE_RUNNING_MS,
} from "../src/event-write-ledger";
import { en } from "../src/i18n/en";
import {
  CREATE_EVENT_INPUT_SCHEMA,
  createEventInput,
  DELETE_EVENT_INPUT_SCHEMA,
  deleteEventInput,
  UPDATE_EVENT_INPUT_SCHEMA,
  updateEventInput,
} from "../src/event-writes";
import worker from "../src/index";
import {
  calendarsAnswerWithEventsWrite,
  createEventAnswer,
  deleteEventAnswer,
  eventsAnswerWithIds,
  updateEventAnswer,
} from "../src/read-model";
import { MARKER_PROPERTY_ID } from "../src/sync/graph-events";
import { BASE, signIn, stopClock } from "./helpers";
import { providerCalls, type ProviderCall } from "./provider-calls";

const DAY = 86_400_000;
const TITLE = "Secret board meeting";
const BODY = "Agenda: layoffs";
const ZONE = "W. Europe Standard Time";
/** A new account per test, so that no Durable Object state carries over. */
let ACCOUNT = "";
const OPEN = "cal-open";
const CLOSED = "cal-closed";
const ON: Partial<Env> = {
  MCP_ENABLED: "1",
  MCP_EVENTS_ENABLED: "1",
  MCP_EVENTS_WRITE_ENABLED: "1",
};
const OFF: Partial<Env> = { MCP_ENABLED: "1", MCP_EVENTS_ENABLED: "1" };
const WRITE_TOOLS = ["create_event", "update_event", "delete_event"];

type Raw = Record<string, unknown>;

const dateIn = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const timeIn = (days: number, hour: number) =>
  `${dateIn(days)}T${String(hour).padStart(2, "0")}:00:00Z`;

/**
 * A mailbox behind the `fetch` spy, in the form of Graph: events by ID with the calendar that holds
 * them, the mailbox zone, and every request. A create with a known `transactionId` meets the first
 * event, as a create with a known event ID does at Google. `hold()` keeps the next create waiting
 * until the test releases it.
 */
function graphMailbox() {
  const events = new Map<string, Raw & { calendar: string }>();
  const byTransaction = new Map<string, string>();
  let held: Promise<void> | undefined;
  let next = 0;
  const graphTime = (value: { dateTime: string; timeZone: string }) => ({
    dateTime: `${value.dateTime.slice(0, 19)}.0000000`,
    timeZone: "UTC",
  });
  const calls = providerCalls(async (call) => {
    const url = new URL(call.url);
    const path = decodeURIComponent(url.pathname.replace(/^\/v1\.0/, ""));
    if (path === "/me/calendar/getSchedule") {
      return Response.json({
        value: [{ scheduleId: "x", workingHours: { timeZone: { name: ZONE } } }],
      });
    }
    if (path === "/me") return Response.json({ mail: "owner@work.example" });
    const created = /^\/me\/calendars\/([^/]+)\/events$/.exec(path);
    if (created && call.method === "POST") {
      const wait = held;
      held = undefined;
      await wait;
      const body = call.body as Raw & {
        transactionId: string;
        start: { dateTime: string; timeZone: string };
        end: { dateTime: string; timeZone: string };
      };
      const first = byTransaction.get(body.transactionId);
      if (first) return Response.json({ id: first }, { status: 201 });
      const id = `evt-${next++}`;
      byTransaction.set(body.transactionId, id);
      events.set(id, {
        id,
        calendar: created[1] ?? "",
        type: "singleInstance",
        subject: body.subject,
        isAllDay: body.isAllDay,
        showAs: body.showAs,
        start: graphTime(body.start),
        end: graphTime(body.end),
        attendees: [],
      });
      return Response.json({ id }, { status: 201 });
    }
    const view = /^\/me\/calendars\/([^/]+)\/calendarView$/.exec(path);
    if (view) {
      return Response.json({
        value: [...events.values()]
          .filter((event) => event.calendar === view[1])
          .map(({ calendar: _, ...event }) => event),
      });
    }
    const one = /^\/me\/events\/([^/]+)$/.exec(path);
    const id = one?.[1] ?? "";
    const event = events.get(id);
    if (one && !event) {
      return Response.json({ error: { code: "ErrorItemNotFound" } }, { status: 404 });
    }
    if (one && event) {
      const { calendar: _, ...read } = event;
      if (call.method === "GET") return Response.json(read);
      if (call.method === "PATCH") {
        events.set(id, { ...event, ...(call.body as Raw) });
        return Response.json({ id });
      }
      if (call.method === "DELETE") {
        events.delete(id);
        return new Response(null, { status: 204 });
      }
    }
    return new Response("unexpected request", { status: 500 });
  });
  /** An event that exists before the test calls, such as one with attendees. */
  const seed = (id: string, calendar: string, fields: Raw = {}) => {
    events.set(id, {
      id,
      calendar,
      type: "singleInstance",
      subject: "Planning",
      isAllDay: false,
      showAs: "busy",
      start: { dateTime: `${dateIn(1)}T09:00:00.0000000`, timeZone: "UTC" },
      end: { dateTime: `${dateIn(1)}T10:00:00.0000000`, timeZone: "UTC" },
      attendees: [],
      ...fields,
    });
  };
  const writes = () => calls.filter((call) => call.method !== "GET" && !isLookup(call));
  const hold = () => {
    let release = () => {};
    held = new Promise((resolve) => {
      release = resolve;
    });
    return release;
  };
  return { events, calls, seed, writes, hold };
}

/** The mailbox zone lookup, which is no write. */
const isLookup = (call: ProviderCall) =>
  call.url.endsWith("/getSchedule") || call.url.endsWith("/me?$select=mail");

async function fetchWorker(request: Request, overrides: Partial<Env>): Promise<Response> {
  const ctx = createExecutionContext();
  const response = await worker.fetch(request, { ...env, ...overrides }, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

function rest(
  token: string,
  method: string,
  path: string,
  body?: object,
  overrides: Partial<Env> = ON,
): Promise<Response> {
  return fetchWorker(
    new Request(`${BASE}/api/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    overrides,
  );
}

interface RpcBody {
  result?: Raw & {
    tools?: { name: string; outputSchema: unknown; inputSchema: unknown; annotations: Raw }[];
    structuredContent?: Raw;
    content?: { text: string }[];
    isError?: boolean;
    instructions?: string;
  };
  error?: { code: number; message: string };
}

async function rpc(
  token: string,
  method: string,
  params: object = {},
  overrides: Partial<Env> = ON,
): Promise<RpcBody> {
  const response = await fetchWorker(
    new Request(`${BASE}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "mcp-protocol-version": "2025-11-25",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    overrides,
  );
  expect(response.status).toBe(200);
  return (await response.json()) as RpcBody;
}

/** A user with a Graph account: one calendar open for writes, one that is not. */
async function setUp() {
  ACCOUNT = `acc-${crypto.randomUUID()}`;
  const { user } = await signIn("owner@example.com");
  const writer = await createApiToken(env, user, {
    name: "writer",
    days: 30,
    events: true,
    eventsWrite: true,
  });
  const reader = await createApiToken(env, user, { name: "reader", days: 30, events: true });
  if (!writer || !reader) throw new Error("no token");
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO accounts (id, user_id, provider, email) VALUES (?, ?, 'microsoft', ?)",
    ).bind(ACCOUNT, user.id, "owner@work.example"),
    env.DB.prepare(
      `INSERT INTO calendars (id, account_id, remote_id, name, is_source, can_edit, events_write)
       VALUES (?, ?, 'open', 'Work', 1, 1, 1), (?, ?, 'closed', 'Family', 1, 1, 0)`,
    ).bind(OPEN, ACCOUNT, CLOSED, ACCOUNT),
  ]);
  const stub: DurableObjectStub<AccountSync> = env.ACCOUNT_SYNC.getByName(ACCOUNT);
  // Not "fake": the instance uses the real Graph client against the `fetch` spy.
  await stub.storeTokens(ACCOUNT, {
    refreshToken: "real",
    accessToken: "real",
    accessExpiresAt: Date.now() + 365 * DAY,
  });
  return { user, writer: writer.token, reader: reader.token, stub };
}

const created = (overrides: Raw = {}) => ({
  calendarId: OPEN,
  title: TITLE,
  start: timeIn(1, 13),
  end: timeIn(1, 14),
  body: BODY,
  location: "Room 4",
  requestId: "request-0001",
  ...overrides,
});

async function auditRows() {
  const { results } = await env.DB.prepare(
    "SELECT kind, account_id AS accountId, detail FROM audit_events WHERE kind LIKE 'event_%' ORDER BY id",
  ).all<{ kind: string; accountId: string; detail: string }>();
  return results.map((row) => ({ ...row, detail: JSON.parse(row.detail) as Raw }));
}

async function usage(userId: string) {
  return env.DB.prepare(
    "SELECT event_writes AS writes, event_writes_day AS day FROM api_usage WHERE user_id = ?",
  )
    .bind(userId)
    .first<{ writes: number; day: string }>();
}

beforeEach(async () => {
  stopClock();
  await env.DB.batch(
    ["api_tokens", "api_usage", "api_usage_total", "rules", "accounts", "audit_events"].map(
      (table) => env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (ACCOUNT) {
    await runInDurableObject(env.ACCOUNT_SYNC.getByName(ACCOUNT), (_instance, state) =>
      state.storage.deleteAlarm(),
    );
  }
});

describe("event writes while a flag is off", () => {
  it("offer no route and no tool, and answer as before", async () => {
    const { writer } = await setUp();
    const mailbox = graphMailbox();
    for (const flags of [OFF, { ...ON, MCP_EVENTS_ENABLED: "" }]) {
      const post = await rest(writer, "POST", "/events", created(), flags);
      expect(post.status).toBe(405);
      expect(post.headers.get("Allow")).toBe("GET, HEAD");
      for (const method of ["PATCH", "DELETE"]) {
        const response = await rest(writer, method, "/events/evt-0", {}, flags);
        expect(response.status).toBe(404);
        expect(await response.json()).toMatchObject({ code: "not_found" });
      }
      const list = await rpc(writer, "tools/list", {}, flags);
      expect(list.result?.tools?.map((tool) => tool.name)).not.toContain("create_event");
      const call = await rpc(
        writer,
        "tools/call",
        { name: "create_event", arguments: created() },
        flags,
      );
      expect(call.error?.code).toBe(-32602);
    }
    expect(mailbox.calls).toEqual([]);
  });
});

describe("list_calendars and the event write switch", () => {
  const calendarsOf = async (token: string, flags: Partial<Env>) => {
    const response = await rest(token, "GET", "/calendars", undefined, flags);
    expect(response.status).toBe(200);
    return ((await response.json()) as { calendars: Raw[] }).calendars;
  };

  it("names eventsWrite per calendar through REST and MCP while the flags are on", async () => {
    const { writer } = await setUp();
    const rows = await calendarsOf(writer, ON);
    expect(rows.map((row) => [row.id, row.eventsWrite])).toEqual([
      [CLOSED, false],
      [OPEN, true],
    ]);
    const call = await rpc(writer, "tools/call", { name: "list_calendars", arguments: {} });
    const listed = (call.result?.structuredContent as { calendars: Raw[] }).calendars;
    expect(listed.map((row) => [row.id, row.eventsWrite])).toEqual([
      [CLOSED, false],
      [OPEN, true],
    ]);
  });

  it("shows false for an opened calendar that slotmirror may no longer edit", async () => {
    const { writer } = await setUp();
    await env.DB.prepare("UPDATE calendars SET can_edit = 0 WHERE id = ?").bind(OPEN).run();
    const rows = await calendarsOf(writer, ON);
    expect(rows.map((row) => [row.id, row.eventsWrite])).toEqual([
      [CLOSED, false],
      [OPEN, false],
    ]);
    graphMailbox();
    const write = await rest(writer, "POST", "/events", created());
    expect(write.status).toBe(403);
  });

  it("shows no eventsWrite while a flag is off, also for an opened calendar", async () => {
    const { writer } = await setUp();
    for (const flags of [
      OFF,
      { ...ON, MCP_EVENTS_ENABLED: "" },
      { ...ON, MCP_EVENTS_WRITE_ENABLED: "" },
    ]) {
      const rows = await calendarsOf(writer, flags);
      expect(rows).toHaveLength(2);
      for (const row of rows) expect(row).not.toHaveProperty("eventsWrite");
      const call = await rpc(
        writer,
        "tools/call",
        { name: "list_calendars", arguments: {} },
        flags,
      );
      const listed = (call.result?.structuredContent as { calendars: Raw[] }).calendars;
      for (const row of listed) expect(row).not.toHaveProperty("eventsWrite");
      const list = await rpc(writer, "tools/list", {}, flags);
      const tool = list.result?.tools?.find((candidate) => candidate.name === "list_calendars");
      expect(JSON.stringify(tool?.outputSchema)).not.toContain("eventsWrite");
    }
  });
});

describe("who may write events", () => {
  it("refuses a credential without events:write with 403, and hides the tools from it", async () => {
    const { reader } = await setUp();
    const mailbox = graphMailbox();
    const response = await rest(reader, "POST", "/events", created());
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "forbidden" });
    const list = await rpc(reader, "tools/list");
    expect(list.result?.tools?.map((tool) => tool.name)).not.toContain("create_event");
    expect(mailbox.calls).toEqual([]);
  });

  it("lists the write tools, their schemas and the event IDs with all flags on", async () => {
    const { writer } = await setUp();
    graphMailbox();
    const list = await rpc(writer, "tools/list");
    const tools = new Map(list.result?.tools?.map((tool) => [tool.name, tool]));
    for (const name of WRITE_TOOLS) expect(tools.has(name)).toBe(true);
    expect(tools.get("create_event")?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
    expect(tools.get("delete_event")?.annotations).toMatchObject({
      destructiveHint: true,
      idempotentHint: true,
    });
    expect(tools.get("list_events")?.outputSchema).toEqual(
      portable(toJSONSchema(eventsAnswerWithIds, { io: "output" })),
    );
    expect(tools.get("list_calendars")?.outputSchema).toEqual(
      portable(toJSONSchema(calendarsAnswerWithEventsWrite, { io: "output" })),
    );
    expect({
      create_event: tools.get("create_event")?.outputSchema,
      update_event: tools.get("update_event")?.outputSchema,
      delete_event: tools.get("delete_event")?.outputSchema,
    }).toEqual({
      create_event: portable(toJSONSchema(createEventAnswer, { io: "output" })),
      update_event: portable(toJSONSchema(updateEventAnswer, { io: "output" })),
      delete_event: portable(toJSONSchema(deleteEventAnswer, { io: "output" })),
    });
    const init = await rpc(writer, "initialize", { protocolVersion: "2025-11-25" });
    expect(init.result?.instructions).toContain("create_event");
  });
});

describe("the served schemas of the event writes", () => {
  it("are the file that the Worker serves, from the answer shapes", async () => {
    // `pnpm openapi:generate` rewrites the file as well.
    const schemas = {
      list_events_with_ids: portable(toJSONSchema(eventsAnswerWithIds, { io: "output" })),
      list_calendars_with_events_write: portable(
        toJSONSchema(calendarsAnswerWithEventsWrite, { io: "output" }),
      ),
      create_event: portable(toJSONSchema(createEventAnswer, { io: "output" })),
      update_event: portable(toJSONSchema(updateEventAnswer, { io: "output" })),
      delete_event: portable(toJSONSchema(deleteEventAnswer, { io: "output" })),
    };
    await expect(`${JSON.stringify(schemas, null, 2)}\n`).toMatchFileSnapshot(
      "../src/mcp-event-write-schemas.json",
    );
  });

  it("take the arguments that the parsers accept", () => {
    const withoutDescriptions = (schema: object) =>
      JSON.parse(
        JSON.stringify(schema, (key, value: unknown) =>
          key === "description" ? undefined : value,
        ),
      ) as object;
    expect(toJSONSchema(createEventInput)).toEqual(withoutDescriptions(CREATE_EVENT_INPUT_SCHEMA));
    expect(toJSONSchema(updateEventInput)).toEqual(withoutDescriptions(UPDATE_EVENT_INPUT_SCHEMA));
    expect(toJSONSchema(deleteEventInput)).toEqual(withoutDescriptions(DELETE_EVENT_INPUT_SCHEMA));
  });
});

describe("creating, changing and deleting an event", () => {
  it("runs through REST and names the event by the ID that list_events shows", async () => {
    const { writer, user } = await setUp();
    const mailbox = graphMailbox();

    const create = await rest(writer, "POST", "/events", created());
    expect(create.status).toBe(200);
    const answer = (await create.json()) as { eventId: string; calendarId: string };
    expect(answer).toEqual({ eventId: expect.any(String), calendarId: OPEN, replayed: false });
    const [post] = mailbox.writes();
    expect(post?.url).toBe("https://graph.microsoft.com/v1.0/me/calendars/open/events");
    expect(post?.body).toMatchObject({ subject: TITLE, showAs: "busy", sensitivity: "normal" });
    expect(post?.body).not.toHaveProperty("attendees");

    const list = await rest(writer, "GET", `/events?start=${dateIn(1)}&end=${dateIn(2)}`);
    const listed = (await list.json()) as { events: { eventId?: string; title: string }[] };
    expect(listed.events.map((event) => event.eventId)).toEqual([answer.eventId]);

    const patch = await rest(writer, "PATCH", `/events/${answer.eventId}`, { title: "Moved" });
    expect(await patch.json()).toEqual({ eventId: answer.eventId, replayed: false });
    const del = await rest(writer, "DELETE", `/events/${answer.eventId}`);
    expect(await del.json()).toEqual({ eventId: answer.eventId, deleted: true, replayed: false });
    expect(mailbox.writes().map((call) => call.method)).toEqual(["POST", "PATCH", "DELETE"]);
    expect(mailbox.events.size).toBe(0);
    expect((await usage(user.id))?.writes).toBe(3);
  });

  it("takes the longest texts that the arguments allow, also sent as JSON escapes", async () => {
    const { writer } = await setUp();
    graphMailbox();
    const longest = created({
      title: "漢".repeat(255),
      location: "漢".repeat(255),
      body: "漢".repeat(2_000),
    });
    const escaped = JSON.stringify(longest).replace(
      /[^\x00-\x7f]/g,
      (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );
    expect(escaped.length).toBeGreaterThan(15_000);
    const response = await fetchWorker(
      new Request(`${BASE}/api/v1/events`, {
        method: "POST",
        headers: { authorization: `Bearer ${writer}`, "content-type": "application/json" },
        body: escaped,
      }),
      ON,
    );
    expect(response.status).toBe(200);

    const tooLarge = await rest(writer, "POST", "/events", {
      ...created({ requestId: "request-0002" }),
      padding: " ".repeat(33 * 1024),
    });
    expect(tooLarge.status).toBe(400);
    expect(await tooLarge.json()).toMatchObject({
      code: "invalid_arguments",
      detail: en.api.errors.body,
    });
  });

  it("runs through MCP with the same answers", async () => {
    const { writer } = await setUp();
    graphMailbox();
    const body = await rpc(writer, "tools/call", { name: "create_event", arguments: created() });
    expect(body.result?.isError).toBeUndefined();
    expect(body.result?.structuredContent).toMatchObject({ calendarId: OPEN, replayed: false });
  });

  it("writes an all-day event of Outlook in the zone of the mailbox", async () => {
    const { writer } = await setUp();
    const mailbox = graphMailbox();
    const response = await rest(
      writer,
      "POST",
      "/events",
      created({ start: dateIn(3), end: dateIn(4) }),
    );
    expect(response.status).toBe(200);
    expect(mailbox.calls.some((call) => call.url.endsWith("/getSchedule"))).toBe(true);
    expect(mailbox.writes()[0]?.body).toMatchObject({
      isAllDay: true,
      start: { dateTime: `${dateIn(3)}T00:00:00`, timeZone: ZONE },
      end: { dateTime: `${dateIn(4)}T00:00:00`, timeZone: ZONE },
    });
  });
});

describe("the guards of an event write", () => {
  it("refuses a calendar that its owner did not open for writes", async () => {
    const { writer } = await setUp();
    const mailbox = graphMailbox();
    const response = await rest(writer, "POST", "/events", created({ calendarId: CLOSED }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "forbidden" });
    expect(mailbox.calls).toEqual([]);
  });

  it("refuses an event ID from a calendar that is not open, although Graph would take it", async () => {
    const { writer } = await setUp();
    const mailbox = graphMailbox();
    mailbox.seed("evt-family", "closed");
    const list = await rest(writer, "GET", `/events?start=${dateIn(1)}&end=${dateIn(2)}`);
    const { events } = (await list.json()) as { events: { eventId?: string }[] };
    const [familyId] = events.map((event) => event.eventId);
    expect(familyId).toBeDefined();

    for (const [method, body] of [
      ["PATCH", { title: "Changed" }],
      ["DELETE", undefined],
    ] as const) {
      const response = await rest(writer, method, `/events/${familyId}`, body);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "forbidden" });
    }
    // Graph addresses /me/events/{id} without the calendar: only the check of the ID's calendar
    // kept the write out.
    expect(mailbox.writes()).toEqual([]);
    expect(mailbox.events.has("evt-family")).toBe(true);
  });

  it("refuses an event ID that was not issued to this user", async () => {
    const { writer } = await setUp();
    const mailbox = graphMailbox();
    mailbox.seed("evt-1", "open");
    const forged = await encodeEventId(env.SESSION_SECRET, "another-user", {
      calendarId: OPEN,
      providerEventId: "evt-1",
    });
    const response = await rest(writer, "DELETE", `/events/${forged}`);
    expect(response.status).toBe(404);
    expect(mailbox.calls).toEqual([]);
  });

  it("refuses a block that slotmirror wrote, and lists no ID for it", async () => {
    const { writer, user } = await setUp();
    const mailbox = graphMailbox();
    mailbox.seed("evt-block", "open", {
      singleValueExtendedProperties: [{ id: MARKER_PROPERTY_ID, value: "tag.m.h" }],
    });
    const list = await rest(
      writer,
      "GET",
      `/events?start=${dateIn(1)}&end=${dateIn(2)}&includeMirrors=true`,
    );
    const { events } = (await list.json()) as { events: { eventId?: string; mirror: boolean }[] };
    expect(events).toEqual([expect.objectContaining({ mirror: true })]);
    expect(events[0]).not.toHaveProperty("eventId");

    const id = await encodeEventId(env.SESSION_SECRET, user.id, {
      calendarId: OPEN,
      providerEventId: "evt-block",
    });
    const response = await rest(writer, "PATCH", `/events/${id}`, { title: "Mine now" });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "conflict", reason: "slotmirror_block" });
    expect(mailbox.writes()).toEqual([]);
    // A refusal costs none of the daily writes.
    expect((await usage(user.id))?.writes ?? 0).toBe(0);
  });

  it("refuses an event with other attendees", async () => {
    const { writer, user } = await setUp();
    const mailbox = graphMailbox();
    mailbox.seed("evt-meeting", "open", {
      attendees: [{ emailAddress: { address: "guest@example.com" }, type: "required" }],
    });
    const id = await encodeEventId(env.SESSION_SECRET, user.id, {
      calendarId: OPEN,
      providerEventId: "evt-meeting",
    });
    const response = await rest(writer, "DELETE", `/events/${id}`);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "conflict", reason: "has_attendees" });
    expect(mailbox.writes()).toEqual([]);
  });

  it("answers a retry with the same requestId from the record, and refuses other input", async () => {
    const { writer, user } = await setUp();
    const mailbox = graphMailbox();
    const first = (await (await rest(writer, "POST", "/events", created())).json()) as Raw;
    const again = (await (await rest(writer, "POST", "/events", created())).json()) as Raw;
    expect(again).toEqual({ ...first, replayed: true });
    expect(mailbox.writes()).toHaveLength(1);

    const reused = await rest(writer, "POST", "/events", created({ title: "Other" }));
    expect(reused.status).toBe(409);
    expect(await reused.json()).toMatchObject({ code: "conflict", reason: "request_reused" });
    expect(mailbox.writes()).toHaveLength(1);
    expect((await usage(user.id))?.writes).toBe(1);
  });

  it("refuses a second call with the same requestId while the first runs", async () => {
    const { writer } = await setUp();
    const mailbox = graphMailbox();
    const release = mailbox.hold();
    const first = rest(writer, "POST", "/events", created());
    await vi.waitFor(() => expect(mailbox.writes()).toHaveLength(1));

    let answered: Response | undefined;
    const second = rest(writer, "POST", "/events", created()).then((response) => {
      answered = response;
    });
    try {
      // The second call answers while the first still waits at the provider.
      await vi.waitFor(() => expect(answered?.status).toBe(409), { timeout: 5_000 });
    } finally {
      release();
    }
    expect(await answered?.json()).toMatchObject({ code: "conflict", reason: "request_running" });
    expect((await first).status).toBe(200);
    await second;
    expect(mailbox.writes()).toHaveLength(1);
    expect(mailbox.events.size).toBe(1);
  });

  it("keeps refusing a second call while the first still waits after its record is old", async () => {
    const { writer, stub } = await setUp();
    const mailbox = graphMailbox();
    const release = mailbox.hold();
    const first = rest(writer, "POST", "/events", created());
    await vi.waitFor(() => expect(mailbox.writes()).toHaveLength(1));
    // The running record passes its lifetime while the write still waits at the provider.
    await runInDurableObject(stub, async (_instance, state) => {
      const records = await state.storage.get<Record<string, { at: number }>>(EVENT_WRITES_KEY);
      for (const record of Object.values(records ?? {})) record.at -= WRITE_RUNNING_MS + 1;
      await state.storage.put(EVENT_WRITES_KEY, records ?? {});
    });

    let answered: Response | undefined;
    const second = rest(writer, "POST", "/events", created()).then((response) => {
      answered = response;
    });
    try {
      await vi.waitFor(() => expect(answered?.status).toBe(409), { timeout: 5_000 });
    } finally {
      release();
    }
    expect(await answered?.json()).toMatchObject({ code: "conflict", reason: "request_running" });
    expect((await first).status).toBe(200);
    await second;
    expect(mailbox.writes()).toHaveLength(1);
    expect(mailbox.events.size).toBe(1);

    // Control: after the first call finished, a retry answers from its record.
    const again = (await (await rest(writer, "POST", "/events", created())).json()) as Raw;
    expect(again).toMatchObject({ replayed: true });
  });

  it("writes a new event for a requestId reused with other arguments after its record expired", async () => {
    const { writer, stub } = await setUp();
    const mailbox = graphMailbox();
    const expire = () =>
      runInDurableObject(stub, async (_instance, state) => {
        const records = await state.storage.get<Record<string, { at: number }>>(EVENT_WRITES_KEY);
        for (const record of Object.values(records ?? {})) record.at -= WRITE_RECORD_KEPT_MS;
        await state.storage.put(EVENT_WRITES_KEY, records ?? {});
      });
    const eventIdOf = async (response: Response) =>
      ((await response.json()) as { eventId: string; replayed: boolean }).eventId;
    const first = await eventIdOf(await rest(writer, "POST", "/events", created()));

    // Control: the same arguments still meet the first event at the provider.
    await expire();
    const retried = await rest(writer, "POST", "/events", created());
    expect(await eventIdOf(retried)).toBe(first);
    expect(mailbox.events.size).toBe(1);

    await expire();
    const reused = await rest(writer, "POST", "/events", created({ title: "Another meeting" }));
    expect(reused.status).toBe(200);
    expect(await eventIdOf(reused)).not.toBe(first);
    expect(mailbox.events.size).toBe(2);
    expect([...mailbox.events.values()].map((event) => event.subject)).toEqual([
      TITLE,
      "Another meeting",
    ]);
  });

  it("stops at the daily cap of event writes", async () => {
    const { writer, user } = await setUp();
    const mailbox = graphMailbox();
    const today = new Date().toISOString().slice(0, 10);
    await env.DB.prepare(
      `INSERT INTO api_usage (user_id, day, event_writes, event_writes_day) VALUES (?, ?, ?, ?)`,
    )
      .bind(user.id, today, EVENT_WRITES_PER_DAY, today)
      .run();
    const response = await rest(writer, "POST", "/events", created());
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(await response.json()).toMatchObject({ code: "limit" });
    expect(mailbox.writes()).toEqual([]);
    // The record of the refused request is gone: the same requestId works once the day turns.
    const record = await runInDurableObject(env.ACCOUNT_SYNC.getByName(ACCOUNT), (_i, state) =>
      state.storage.get<Record<string, unknown>>("eventWriteRequests"),
    );
    expect(Object.keys(record ?? {})).toEqual([]);
  });
});

describe("what an event write leaves behind", () => {
  it("audits IDs and times only", async () => {
    const { writer, user } = await setUp();
    const mailbox = graphMailbox();
    const answer = (await (await rest(writer, "POST", "/events", created())).json()) as {
      eventId: string;
    };
    await rest(writer, "PATCH", `/events/${answer.eventId}`, { title: "Moved" });
    mailbox.seed("evt-meeting", "open", { attendees: [{ emailAddress: { address: "g@x.io" } }] });
    const meeting = await encodeEventId(env.SESSION_SECRET, user.id, {
      calendarId: OPEN,
      providerEventId: "evt-meeting",
    });
    await rest(writer, "DELETE", `/events/${meeting}`);
    // A replay writes no second row.
    await rest(writer, "POST", "/events", created());

    expect(await auditRows()).toEqual([
      {
        kind: "event_created",
        accountId: ACCOUNT,
        detail: {
          calendarId: OPEN,
          start: new Date(timeIn(1, 13)).toISOString(),
          end: new Date(timeIn(1, 14)).toISOString(),
          allDay: false,
        },
      },
      { kind: "event_updated", accountId: ACCOUNT, detail: { calendarId: OPEN } },
      {
        kind: "event_write_refused",
        accountId: ACCOUNT,
        detail: { calendarId: OPEN, operation: "delete", reason: "has_attendees" },
      },
    ]);
    const text = JSON.stringify(await auditRows());
    expect(text).not.toContain(TITLE);
    expect(text).not.toContain("evt-");
  });

  it("logs no title and no body, also when the provider fails and echoes them", async () => {
    const lines: string[] = [];
    for (const level of ["log", "info", "warn", "error", "debug"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(
          args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "),
        );
      });
    }
    const { writer } = await setUp();
    providerCalls(() =>
      Response.json(
        { error: { code: "ErrorInvalidRequest", message: `Bad subject ${TITLE} ${BODY}` } },
        { status: 400 },
      ),
    );
    const response = await rest(writer, "POST", "/events", created());
    expect(response.status).toBe(500);
    // The control: the failure was logged.
    expect(lines.join("\n")).toContain("events.write_failed");
    expect(lines.join("\n")).not.toContain(TITLE);
    expect(lines.join("\n")).not.toContain(BODY);
  });
});

/**
 * The served form of a JSON Schema: a `type` list becomes `anyOf`, one type per branch, as
 * `src/mcp-output-schemas.json` holds it.
 */
function portable(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(portable);
  if (typeof schema !== "object" || schema === null) return schema;
  const entries = Object.entries(schema).map(([key, value]) => [key, portable(value)] as const);
  const node: Record<string, unknown> = Object.fromEntries(entries);
  if (Array.isArray(node.type)) {
    const { type, ...rest } = node;
    return { ...rest, anyOf: (type as string[]).map((one) => ({ type: one })) };
  }
  return node;
}
