import {
  createExecutionContext,
  runInDurableObject,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as zm from "zod/mini";
import type { AccountSync } from "../src/account-sync";
import { createApiToken } from "../src/api-tokens";
import {
  FREE_BUSY_INPUT_SCHEMA,
  FREE_TIME_INPUT_SCHEMA,
  freeBusyInput,
  freeTimeInput,
} from "../src/mcp-availability";
import {
  changeFakeWireEvent,
  type FakeEvent,
  type FakeWireFields,
} from "../src/providers/fake-calendar";
import worker from "../src/index";
import { freeBusyAnswer, freeTimeAnswer } from "../src/read-model";
import { BASE, EMPTY_FAKE_SEED, noFakeNetwork, signIn, stopClock } from "./helpers";

const DAY = 86_400_000;
/** A fixed winter day, so that the offsets in the answers do not depend on today's date. */
const START = "2027-01-15";
const END = "2027-01-16";
const at = (hour: number, minute = 0) =>
  `2027-01-15T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`;

type Stub = DurableObjectStub<AccountSync>;
const stubs = new Set<string>();

function stubOf(accountId: string): Stub {
  stubs.add(accountId);
  return env.ACCOUNT_SYNC.getByName(accountId);
}

interface RpcBody {
  result?: Record<string, unknown> & {
    structuredContent?: Record<string, unknown>;
    content?: { type: string; text: string }[];
    isError?: boolean;
    tools?: { name: string; inputSchema: unknown; outputSchema: unknown; annotations: object }[];
  };
  error?: { code: number; message: string };
}

/** A request to the deployment, with some variables changed if `overrides` names them. */
async function fetchWith(overrides: Partial<Env>, url: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(new Request(url, init), { ...env, ...overrides }, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

async function rpc(
  token: string,
  method: string,
  params: object = {},
  overrides: Partial<Env> = {},
): Promise<RpcBody> {
  const response = await fetchWith(overrides, `${BASE}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "mcp-protocol-version": "2025-11-25",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as RpcBody;
}

async function toolNames(token: string, overrides: Partial<Env> = {}): Promise<string[]> {
  return ((await rpc(token, "tools/list", {}, overrides)).result?.tools ?? []).map(
    (tool) => tool.name,
  );
}

function call(token: string, name: string, args: unknown) {
  return rpc(token, "tools/call", { name, arguments: args });
}

async function answerOf(token: string, name: string, args: object) {
  const body = await call(token, name, args);
  expect(body.result?.isError, body.result?.content?.[0]?.text).toBeUndefined();
  return body.result?.structuredContent as Record<string, unknown>;
}

/** A user with one token per kind of access. */
async function user(email = "owner@example.com") {
  const { user: signedIn } = await signIn(email);
  const issue = async (name: string, access: { events?: boolean; freebusy?: boolean }) => {
    const created = await createApiToken(env, signedIn, { name, days: 30, ...access });
    if (!created) throw new Error("no token");
    return created.token;
  };
  return {
    userId: signedIn.id,
    freebusy: await issue("times", { freebusy: true }),
    events: await issue("events", { events: true }),
    plain: await issue("plain", {}),
  };
}

/** A simulated account with its main calendar as a source calendar. */
async function account(userId: string, id: string, calendar = "Work"): Promise<Stub> {
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO accounts (id, user_id, provider, email) VALUES (?, ?, 'microsoft', ?)",
    ).bind(id, userId, `${id}@example.com`),
    env.DB.prepare(
      `INSERT INTO calendars (id, account_id, remote_id, name, is_source)
       VALUES (?, ?, 'main', ?, 1)`,
    ).bind(`${id}-main`, id, calendar),
  ]);
  const stub = stubOf(id);
  await stub.storeTokens(id, {
    refreshToken: "fake",
    accessToken: "fake",
    accessExpiresAt: Date.now() + 365 * DAY,
  });
  await stub.seedFake(EMPTY_FAKE_SEED, 0);
  return stub;
}

/** An event in the provider's wire format, read through the real Graph parser. */
function wireEvent(stub: Stub, key: string, event: FakeWireFields): Promise<void> {
  return runInDurableObject(stub, (_instance, state) =>
    changeFakeWireEvent(state.storage.sql, { change: "create", key, event }, "UTC"),
  );
}

const event = (id: string, from: string, to: string, fields: Partial<FakeEvent> = {}) => ({
  id,
  start: from,
  end: to,
  ...fields,
});

const SECRETS = ["SECRET-TITLE", "SECRET-PLACE", "secret-guest@example.com", "SECRET-BODY"];

beforeEach(async () => {
  stopClock();
  noFakeNetwork();
  await env.DB.batch(
    ["api_tokens", "api_usage", "api_usage_total", "rules", "accounts", "audit_events"].map(
      (table) => env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await Promise.all(
    [...stubs].map((id) =>
      runInDurableObject(stubOf(id), (_instance, state) => state.storage.deleteAlarm()),
    ),
  );
  stubs.clear();
});

describe("who may call the free/busy tools", () => {
  it("lists them for a free/busy or event credential, not for a plain one", async () => {
    const { freebusy, events, plain } = await user();
    const base = ["list_accounts", "list_calendars", "list_rules", "get_sync_status"];
    expect(await toolNames(freebusy)).toEqual([...base, "get_free_busy", "find_free_time"]);
    expect(await toolNames(events)).toEqual([
      ...base,
      "list_events",
      "get_free_busy",
      "find_free_time",
    ]);
    expect(await toolNames(plain)).toEqual(base);
    const refused = await call(plain, "get_free_busy", {});
    expect(refused.error?.code).toBe(-32602);
    expect(refused.result).toBeUndefined();
    // A free/busy credential reads no event content.
    expect((await call(freebusy, "list_events", {})).error?.code).toBe(-32602);
  });

  it("marks the tools as reading the outside world, and still read-only", async () => {
    const { freebusy } = await user();
    const tools = (await rpc(freebusy, "tools/list")).result?.tools ?? [];
    for (const name of ["get_free_busy", "find_free_time"]) {
      expect(tools.find((tool) => tool.name === name)?.annotations, name).toEqual({
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      });
    }
  });

  it("do not exist without MCP_FREEBUSY_ENABLED=1, also for a credential that allowed them", async () => {
    const { freebusy, events } = await user();
    const base = ["list_accounts", "list_calendars", "list_rules", "get_sync_status"];
    for (const value of ["", "0", "true"]) {
      const off = { MCP_FREEBUSY_ENABLED: value };
      expect(await toolNames(freebusy, off), value).toEqual(base);
      expect(await toolNames(events, off), value).toEqual([...base, "list_events"]);
      const refused = await rpc(freebusy, "tools/call", { name: "get_free_busy" }, off);
      expect(refused.error?.code, value).toBe(-32602);
      for (const path of ["/freebusy", "/free-time?durationMinutes=30"]) {
        const response = await fetchWith(off, `${BASE}/api/v1${path}`, {
          headers: { authorization: `Bearer ${freebusy}` },
        });
        expect(response.status, `${value} ${path}`).toBe(404);
      }
    }
    // Control: the same credentials see the tools with the flag on.
    expect(await toolNames(freebusy, { MCP_FREEBUSY_ENABLED: "1" })).toContain("get_free_busy");
  });
});

describe("get_free_busy", () => {
  it("joins the busy time of all calendars and leaves out what does not block", async () => {
    const { userId, freebusy, events } = await user();
    const work = await account(userId, "fb-a", "Work");
    const home = await account(userId, "fb-b", "Home");
    await work.addFakeEvent(event("one", at(9), at(10), { subject: "SECRET-TITLE" }));
    await home.addFakeEvent(event("two", at(9, 30), at(11), { showAs: "tentative" }));
    await home.addFakeEvent(event("free", at(12), at(13), { showAs: "free" }));
    await work.addFakeEvent(event("day", START, END, { allDay: true, showAs: "free" }));
    await work.addFakeEvent(event("private", at(15), at(16), { isPrivate: true }));
    await wireEvent(work, "declined", {
      start: { dateTime: at(17).slice(0, 19), timeZone: "UTC" },
      end: { dateTime: at(18).slice(0, 19), timeZone: "UTC" },
      title: "SECRET-TITLE",
      location: "SECRET-PLACE",
      description: "SECRET-BODY",
      attendees: ["secret-guest@example.com"],
      response: "declined",
    });
    await wireEvent(work, "accepted", {
      start: { dateTime: at(19).slice(0, 19), timeZone: "UTC" },
      end: { dateTime: at(20).slice(0, 19), timeZone: "UTC" },
      title: "SECRET-TITLE",
      location: "SECRET-PLACE",
      description: "SECRET-BODY",
      attendees: ["secret-guest@example.com"],
    });
    const answer = await answerOf(freebusy, "get_free_busy", { start: START, timeZone: "UTC" });
    expect(answer).toEqual({
      start: "2027-01-15T00:00:00Z",
      end: "2027-01-16T00:00:00Z",
      timeZone: "UTC",
      busy: [
        { start: "2027-01-15T09:00:00Z", end: "2027-01-15T11:00:00Z" },
        { start: "2027-01-15T15:00:00Z", end: "2027-01-15T16:00:00Z" },
        { start: "2027-01-15T19:00:00Z", end: "2027-01-15T20:00:00Z" },
      ],
      errors: [],
      truncated: false,
      calendarsTruncated: false,
    });
    expect(freeBusyAnswer.safeParse(answer).success).toBe(true);
    const text = JSON.stringify(await call(freebusy, "get_free_busy", { start: START }));
    for (const secret of SECRETS) expect(text).not.toContain(secret);
    // Control: the same calendars hold the secrets, as list_events shows them.
    const listed = JSON.stringify(await call(events, "list_events", { start: START }));
    expect(listed).toContain("SECRET-TITLE");
    expect(listed).toContain("SECRET-PLACE");
  });

  it("counts a block that slotmirror wrote once with its event, and alone without it", async () => {
    const { userId, freebusy, events } = await user();
    const source = await account(userId, "fbm-a", "Work");
    const target = await account(userId, "fbm-b", "Home");
    await env.DB.prepare(
      `INSERT INTO rules (id, user_id, source_calendar_id, target_calendar_id, options)
       VALUES ('fbm-rule', ?, 'fbm-a-main', 'fbm-b-main', '{"daysAhead": 30}')`,
    )
      .bind(userId)
      .run();
    const tomorrow = Math.floor(Date.now() / DAY) * DAY + DAY + 10 * 3_600_000;
    await source.addFakeEvent(
      event(
        "meeting",
        new Date(tomorrow).toISOString(),
        new Date(tomorrow + 3_600_000).toISOString(),
      ),
    );
    expect((await target.runRule("fbm-rule")).stats.create).toBe(1);
    await target.addFakeEvent(
      event(
        "own",
        new Date(tomorrow + 2 * 3_600_000).toISOString(),
        new Date(tomorrow + 3 * 3_600_000).toISOString(),
      ),
    );
    const window = {
      start: new Date(tomorrow - 3_600_000).toISOString(),
      end: new Date(tomorrow + 4 * 3_600_000).toISOString(),
      timeZone: "UTC",
    };
    const answer = await answerOf(freebusy, "get_free_busy", window);
    const iso = (ms: number) => new Date(ms).toISOString().replace(".000Z", "Z");
    // The block in Home copies the meeting in Work; both hold the same time, which counts once.
    expect(answer.busy).toEqual([
      { start: iso(tomorrow), end: iso(tomorrow + 3_600_000) },
      { start: iso(tomorrow + 2 * 3_600_000), end: iso(tomorrow + 3 * 3_600_000) },
    ]);
    // Home alone holds the block at the time of the meeting: the user is busy then, although the
    // call does not read the meeting in Work.
    const home = await answerOf(freebusy, "get_free_busy", { ...window, calendars: ["Home"] });
    expect(home.busy).toEqual([
      { start: iso(tomorrow), end: iso(tomorrow + 3_600_000) },
      { start: iso(tomorrow + 2 * 3_600_000), end: iso(tomorrow + 3 * 3_600_000) },
    ]);
    // Control: list_events sees the block when asked for it.
    const all = await answerOf(events, "list_events", { ...window, includeMirrors: true });
    expect((all.events as { mirror: boolean }[]).some((item) => item.mirror)).toBe(true);
  });

  it("counts an all-day event that blocks, from local midnight to local midnight", async () => {
    const { userId, freebusy } = await user();
    const work = await account(userId, "fbd-a");
    // 28 March 2027: Vienna moves to summer time, so the day has 23 hours.
    await work.addFakeEvent(
      event("away", "2027-03-28", "2027-03-29", { allDay: true, showAs: "oof" }),
    );
    await work.addFakeEvent(
      event("holiday", "2027-03-29", "2027-03-30", { allDay: true, showAs: "free" }),
    );
    // 7 November 2027: New York goes back to standard time, so the day has 25 hours.
    await work.addFakeEvent(event("trip", "2027-11-07", "2027-11-08", { allDay: true }));
    const vienna = await answerOf(freebusy, "get_free_busy", {
      start: "2027-03-27",
      end: "2027-03-31",
      timeZone: "Europe/Vienna",
    });
    expect(vienna.busy).toEqual([
      { start: "2027-03-28T00:00:00+01:00", end: "2027-03-29T00:00:00+02:00" },
    ]);
    const newYork = await answerOf(freebusy, "get_free_busy", {
      start: "2027-11-06",
      end: "2027-11-09",
      timeZone: "America/New_York",
    });
    expect(newYork.busy).toEqual([
      { start: "2027-11-07T00:00:00-04:00", end: "2027-11-08T00:00:00-05:00" },
    ]);
    // The day out of office leaves no free hour; the free holiday leaves its working hours.
    const free = await answerOf(freebusy, "find_free_time", {
      start: "2027-03-27",
      end: "2027-03-30",
      timeZone: "Europe/Vienna",
      durationMinutes: 60,
      workStart: "09:00",
      workEnd: "17:00",
    });
    expect(free.free).toEqual([
      { start: "2027-03-27T09:00:00+01:00", end: "2027-03-27T17:00:00+01:00" },
      { start: "2027-03-29T09:00:00+02:00", end: "2027-03-29T17:00:00+02:00" },
    ]);
  });

  it("gets only the times of events from the account's instance", async () => {
    const { userId } = await user();
    const work = await account(userId, "fbt-a");
    await work.addFakeEvent(event("one", at(9), at(10), { subject: "SECRET-TITLE" }));
    const read = await work.readEventTimes("main", {
      start: new Date(`${START}T00:00:00Z`),
      end: new Date(`${END}T00:00:00Z`),
    });
    if (read.kind !== "events") throw new Error(`no events: ${read.kind}`);
    expect(read.events).toHaveLength(1);
    expect(Object.keys(read.events[0] ?? {}).sort()).toEqual([
      "allDay",
      "declined",
      "end",
      "isMirror",
      "showAs",
      "start",
    ]);
    expect(JSON.stringify(read)).not.toContain("SECRET-TITLE");
  });

  it("reads only the token user's calendars", async () => {
    const mine = await user("admin@example.com");
    const other = await user("other@elsewhere.org");
    await (await account(other.userId, "fbo-a")).addFakeEvent(event("x", at(9), at(10)));
    await (await account(mine.userId, "fbo-b")).addFakeEvent(event("y", at(14), at(15)));
    const answer = await answerOf(mine.freebusy, "get_free_busy", {
      start: START,
      timeZone: "UTC",
    });
    expect(answer.busy).toEqual([{ start: "2027-01-15T14:00:00Z", end: "2027-01-15T15:00:00Z" }]);
  });
});

describe("find_free_time", () => {
  it("returns the free stretches of at least the duration within working hours", async () => {
    const { userId, freebusy } = await user();
    const work = await account(userId, "ft-a");
    const home = await account(userId, "ft-b");
    await work.addFakeEvent(event("one", at(9), at(10)));
    await home.addFakeEvent(event("two", at(10), at(10, 45)));
    await work.addFakeEvent(event("three", at(11, 15), at(12)));
    await home.addFakeEvent(event("four", at(13), at(16)));
    const answer = await answerOf(freebusy, "find_free_time", {
      start: START,
      timeZone: "Europe/Vienna",
      durationMinutes: 45,
      workStart: "09:00",
      workEnd: "18:00",
      workDays: ["fri"],
    });
    expect(answer).toEqual({
      start: "2027-01-15T00:00:00+01:00",
      end: "2027-01-16T00:00:00+01:00",
      timeZone: "Europe/Vienna",
      durationMinutes: 45,
      // Working hours 08:00 to 17:00 UTC; the gap 10:45 to 11:15 UTC is too short.
      free: [
        { start: "2027-01-15T09:00:00+01:00", end: "2027-01-15T10:00:00+01:00" },
        { start: "2027-01-15T13:00:00+01:00", end: "2027-01-15T14:00:00+01:00" },
        { start: "2027-01-15T17:00:00+01:00", end: "2027-01-15T18:00:00+01:00" },
      ],
      errors: [],
      truncated: false,
      calendarsTruncated: false,
    });
    expect(freeTimeAnswer.safeParse(answer).success).toBe(true);
  });

  it("finds no time on a day outside the working days", async () => {
    const { freebusy } = await user();
    const answer = await answerOf(freebusy, "find_free_time", {
      start: START,
      timeZone: "UTC",
      durationMinutes: 30,
      workDays: ["sat", "sun"],
    });
    expect(answer.free).toEqual([]);
  });

  it("logs a failed read under the name of the tool", async () => {
    const { userId, freebusy } = await user();
    const broken = await account(userId, "ftl-a");
    await broken.injectFakeFault({ kind: "reads_fail", error: "server" });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const answer = await answerOf(freebusy, "get_free_busy", { start: START, timeZone: "UTC" });
    expect(answer.errors).toEqual([{ accountId: "ftl-a", calendar: "Work", code: "failed" }]);
    const text = JSON.stringify(logged.mock.calls);
    expect(text).toContain("mcp.get_free_busy_read_failed");
    expect(text).not.toContain("list_events");
  });

  it("names a calendar it could not read, and answers from the others", async () => {
    const { userId, freebusy } = await user();
    await account(userId, "fte-a");
    await env.DB.prepare("UPDATE accounts SET needs_reconnect = 1 WHERE id = 'fte-a'").run();
    const answer = await answerOf(freebusy, "find_free_time", {
      start: START,
      timeZone: "UTC",
      durationMinutes: 60,
    });
    expect(answer.errors).toEqual([{ accountId: "fte-a", calendar: "Work", code: "reconnect" }]);
    expect(answer.free).toEqual([{ start: "2027-01-15T00:00:00Z", end: "2027-01-16T00:00:00Z" }]);
  });
});

describe("arguments", () => {
  const refusals: [string, string, unknown, RegExp][] = [
    ["an unknown argument", "get_free_busy", { query: "x" }, /Allowed: start, end, timeZone/],
    ["a list", "get_free_busy", [], /Allowed: start/],
    ["a word as time", "get_free_busy", { start: "tomorrow" }, /YYYY-MM-DD/],
    ["an unknown zone", "get_free_busy", { timeZone: "Mars/Base" }, /IANA/],
    [
      "a window over 31 days",
      "get_free_busy",
      { start: "2027-01-01", end: "2027-02-02" },
      /31 days/,
    ],
    ["no duration", "find_free_time", {}, /durationMinutes must be a whole number from 5 to 480/],
    ["a duration below 5", "find_free_time", { durationMinutes: 4 }, /from 5 to 480/],
    ["a duration above 480", "find_free_time", { durationMinutes: 481 }, /from 5 to 480/],
    ["a duration with a fraction", "find_free_time", { durationMinutes: 30.5 }, /from 5 to 480/],
    ["a duration as text", "find_free_time", { durationMinutes: "30" }, /from 5 to 480/],
    [
      "a start of work without an end",
      "find_free_time",
      { durationMinutes: 30, workStart: "09:00" },
      /workStart and workEnd go together/,
    ],
    [
      "an end of work before its start",
      "find_free_time",
      { durationMinutes: 30, workStart: "17:00", workEnd: "09:00" },
      /workEnd after workStart/,
    ],
    [
      "a time of work out of range",
      "find_free_time",
      { durationMinutes: 30, workStart: "09:00", workEnd: "25:00" },
      /HH:MM/,
    ],
    [
      "an unknown weekday",
      "find_free_time",
      { durationMinutes: 30, workDays: ["monday"] },
      /workDays takes/,
    ],
    [
      "a weekday twice",
      "find_free_time",
      { durationMinutes: 30, workDays: ["mon", "mon"] },
      /workDays takes/,
    ],
    [
      "an argument of list_events",
      "find_free_time",
      { durationMinutes: 30, includeMirrors: true },
      /Allowed: start, end, timeZone, accounts, calendars, durationMinutes/,
    ],
  ];
  for (const [label, name, args, message] of refusals) {
    it(`refuses ${label} in ${name} with a tool error the model can read`, async () => {
      const { freebusy } = await user();
      const body = await call(freebusy, name, args);
      expect(body.result?.isError).toBe(true);
      expect(body.result?.content?.[0]?.text).toMatch(message);
      expect(body.result).not.toHaveProperty("structuredContent");
    });
  }

  it("takes 24:00 as the end of the working day", async () => {
    const { freebusy } = await user();
    const answer = await answerOf(freebusy, "find_free_time", {
      start: START,
      timeZone: "UTC",
      durationMinutes: 480,
      workStart: "16:00",
      workEnd: "24:00",
    });
    expect(answer.free).toEqual([{ start: "2027-01-15T16:00:00Z", end: "2027-01-16T00:00:00Z" }]);
  });
});

describe("schemas", () => {
  /** See test/mcp.test.ts: a `type` list is served as `anyOf`. */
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

  function withoutDescriptions(schema: unknown): unknown {
    return JSON.parse(JSON.stringify(schema), (key, value: unknown) =>
      key === "description" ? undefined : value,
    );
  }

  it("publishes the answer shapes and the argument shapes of the code", async () => {
    const { freebusy } = await user();
    const tools = (await rpc(freebusy, "tools/list")).result?.tools ?? [];
    const busy = tools.find((tool) => tool.name === "get_free_busy");
    const free = tools.find((tool) => tool.name === "find_free_time");
    expect(busy?.outputSchema).toEqual(portable(zm.toJSONSchema(freeBusyAnswer, { io: "output" })));
    expect(free?.outputSchema).toEqual(portable(zm.toJSONSchema(freeTimeAnswer, { io: "output" })));
    expect(busy?.inputSchema).toEqual(FREE_BUSY_INPUT_SCHEMA);
    expect(free?.inputSchema).toEqual(FREE_TIME_INPUT_SCHEMA);
    expect(withoutDescriptions(busy?.inputSchema)).toEqual(
      zm.toJSONSchema(freeBusyInput, { io: "input" }),
    );
    expect(withoutDescriptions(free?.inputSchema)).toEqual(
      zm.toJSONSchema(freeTimeInput, { io: "input" }),
    );
  });
});

describe("REST", () => {
  const get = (path: string, token: string) =>
    exports.default.fetch(`${BASE}/api/v1${path}`, {
      headers: { authorization: `Bearer ${token}` },
    });

  it("answers /freebusy and /free-time as the tools do", async () => {
    const { userId, freebusy } = await user();
    await (await account(userId, "fbr-a")).addFakeEvent(event("one", at(9), at(10)));
    const window = { start: START, timeZone: "UTC" };
    const busy = await get(`/freebusy?start=${START}&timeZone=UTC`, freebusy);
    expect(busy.status).toBe(200);
    expect(await busy.json()).toEqual(await answerOf(freebusy, "get_free_busy", window));
    const free = await get(
      `/free-time?start=${START}&timeZone=UTC&durationMinutes=60&workStart=08:00&workEnd=12:00&workDays=fri`,
      freebusy,
    );
    expect(free.status).toBe(200);
    expect(await free.json()).toEqual(
      await answerOf(freebusy, "find_free_time", {
        ...window,
        durationMinutes: 60,
        workStart: "08:00",
        workEnd: "12:00",
        workDays: ["fri"],
      }),
    );
  });

  it("refuses a duration that is no whole number, and a credential without free/busy", async () => {
    const { freebusy, plain } = await user();
    for (const value of ["abc", "30.5", "", "1e2"]) {
      const response = await get(`/free-time?durationMinutes=${value}`, freebusy);
      expect(response.status, value).toBe(400);
      expect(((await response.json()) as { detail: string }).detail).toMatch(/from 5 to 480/);
    }
    expect((await get("/freebusy", plain)).status).toBe(403);
    expect((await get("/free-time?durationMinutes=30", plain)).status).toBe(403);
  });
});
