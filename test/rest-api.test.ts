import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import openApiFile from "../src/api/openapi.json";
import { buildOpenApiDocument } from "../src/api/openapi";
import { OPERATIONS } from "../src/api/operations";
import { createApiToken, DAILY_TOOL_CALLS, RESERVED_ROWS } from "../src/api-tokens";
import type { AppEnv } from "../src/app-env";
import { de } from "../src/i18n/de";
import { en } from "../src/i18n/en";
import worker from "../src/index";
import { crossSiteGuard } from "../src/request-guard";
import { addAccount, BASE, signIn } from "./helpers";

type Headers = Record<string, string>;

interface ProblemBody {
  type: string;
  title: string;
  status: number;
  code: string;
  detail: string;
}

function get(path: string, headers: Headers = {}): Promise<Response> {
  return exports.default.fetch(`${BASE}/api/v1${path}`, { headers });
}

/** A request against a changed environment, for flags the shared bindings cannot show. */
async function fetchWith(overrides: Partial<Env>, path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`${BASE}/api/v1${path}`, init),
    { ...env, ...overrides },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

const bearer = (token: string): Headers => ({ authorization: `Bearer ${token}` });

async function problemOf(response: Response): Promise<ProblemBody> {
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  expect(response.headers.get("cache-control")).toBe("no-store");
  const body = (await response.json()) as ProblemBody;
  expect(body.type).toBe("about:blank");
  expect(body.status).toBe(response.status);
  return body;
}

/** The structured answer of an MCP tool call, for the same credential. */
async function mcpAnswer(token: string, name: string, args: object = {}) {
  const response = await exports.default.fetch(`${BASE}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "mcp-protocol-version": "2025-11-25",
      ...bearer(token),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const body = (await response.json()) as { result?: { structuredContent?: unknown } };
  return body.result?.structuredContent;
}

async function tokensFor(email: string) {
  const { user, cookie } = await signIn(email);
  const read = await createApiToken(env, user, { name: "read", days: 30 });
  const events = await createApiToken(env, user, { name: "events", days: 30, events: true });
  if (!read || !events) throw new Error("no token");
  return { userId: user.id, cookie, read: read.token, events: events.token };
}

/** Two accounts with a calendar each, one of them a source, and one rule between them. */
async function seed(userId: string, prefix: string) {
  await addAccount(userId, `${prefix}-a`, `${prefix}-a@example.com`);
  await addAccount(userId, `${prefix}-b`, `${prefix}-b@example.com`);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO calendars (id, account_id, remote_id, name, is_default, is_source, can_edit)
       VALUES (?1 || '-ca', ?1 || '-a', 'remote-secret-a', 'Work', 1, 1, 1),
              (?1 || '-cb', ?1 || '-b', 'remote-secret-b', 'Home', 0, 0, 1)`,
    ).bind(prefix),
    env.DB.prepare(
      `INSERT INTO rules (id, user_id, source_calendar_id, target_calendar_id, options)
       VALUES (?1 || '-rule', ?2, ?1 || '-ca', ?1 || '-cb', '{}')`,
    ).bind(prefix, userId),
  ]);
}

async function usage(userId: string) {
  return env.DB.prepare("SELECT calls, rows_read AS rowsRead FROM api_usage WHERE user_id = ?")
    .bind(userId)
    .first<{ calls: number; rowsRead: number }>();
}

async function setMembers(value: "all" | "off") {
  await env.DB.prepare("UPDATE orgs SET mcp_for_members = ? WHERE id = 'default'")
    .bind(value)
    .run();
}

// Tests of a file share one database, and each test expects its users without tokens and rules.
beforeEach(async () => {
  await env.DB.batch(
    ["api_tokens", "api_usage", "api_usage_total", "rules", "accounts", "audit_events"].map(
      (table) => env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
  await setMembers("all");
});

const FUTURE_WINDOW = "start=2036-01-05&end=2036-01-06&timeZone=UTC";

describe("the resources of /api/v1", () => {
  it("answers each resource with the answer of the MCP tool of the same operation", async () => {
    const { userId, events } = await tokensFor("owner@example.com");
    await seed(userId, "same");
    const window = { start: "2036-01-05", end: "2036-01-06", timeZone: "UTC" };
    const argumentsOf: Partial<Record<string, { query: string; args: object }>> = {
      list_events: { query: `?${FUTURE_WINDOW}`, args: window },
      get_free_busy: { query: `?${FUTURE_WINDOW}`, args: window },
      find_free_time: {
        query: `?${FUTURE_WINDOW}&durationMinutes=30`,
        args: { ...window, durationMinutes: 30 },
      },
    };
    // The writes have their own tests in `test/sync-control.test.ts`.
    for (const operation of OPERATIONS.filter((op) => !op.write)) {
      const { query, args } = argumentsOf[operation.name] ?? { query: "", args: {} };
      const response = await get(`${operation.path}${query}`, bearer(events));
      expect(response.status, operation.name).toBe(200);
      expect(response.headers.get("content-type")).toMatch(/^application\/json/);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const answer: unknown = await response.json();
      const tool = await mcpAnswer(events, operation.name, args);
      expect(answer, operation.name).toEqual(tool);
    }
    // Control: the answers hold the seeded data, so equal answers are not two empty ones.
    const accounts = (await (await get("/accounts", bearer(events))).json()) as {
      accounts: unknown[];
    };
    expect(accounts.accounts).toHaveLength(2);
  });

  it("lists the calendars of the user's accounts with the allowed fields only", async () => {
    const owner = await tokensFor("owner@example.com");
    const other = await tokensFor("other@elsewhere.org");
    await seed(owner.userId, "mine");
    await seed(other.userId, "theirs");
    const response = await get("/calendars", bearer(owner.read));
    expect(await response.json()).toEqual({
      calendars: [
        {
          id: "mine-ca",
          accountId: "mine-a",
          name: "Work",
          default: true,
          source: true,
          writable: true,
        },
        {
          id: "mine-cb",
          accountId: "mine-b",
          name: "Home",
          default: false,
          source: false,
          writable: true,
        },
      ],
      truncated: false,
    });
  });

  it("takes the arguments of list_events as query parameters of the same name", async () => {
    const { userId, events } = await tokensFor("owner@example.com");
    await seed(userId, "args");
    await env.DB.prepare("UPDATE accounts SET needs_reconnect = 1 WHERE id = 'args-a'").run();
    const query = `${FUTURE_WINDOW}&accounts=args-a&accounts=nobody&calendars=Work&query=x&includeMirrors=true`;
    const response = await get(`/events?${query}`, bearer(events));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      start: "2036-01-05T00:00:00Z",
      end: "2036-01-06T00:00:00Z",
      timeZone: "UTC",
      events: [],
      // The calendar matched both filters; its account needs reconnecting, so it was not read.
      errors: [{ accountId: "args-a", calendar: "Work", code: "reconnect" }],
      truncated: false,
      calendarsTruncated: false,
    });
  });
});

describe("credentials at /api/v1", () => {
  it("refuses a request without a token, and names an invalid token as such", async () => {
    const missing = await get("/accounts");
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toBe("Bearer");
    expect(await problemOf(missing)).toEqual({
      type: "about:blank",
      title: "Unauthorized",
      status: 401,
      code: "unauthorized",
      detail: en.mcp.errors.unauthorized,
    });
    const invalid = await get("/accounts", bearer(`sm_pat_${"b".repeat(43)}`));
    expect(invalid.status).toBe(401);
    expect(invalid.headers.get("www-authenticate")).toBe('Bearer error="invalid_token"');
  });

  it("reads no cookie: a session alone is refused, and a token wins over another user's session", async () => {
    const owner = await tokensFor("owner@example.com");
    const other = await tokensFor("other@elsewhere.org");
    await seed(owner.userId, "own");
    await seed(other.userId, "foreign");
    const sessionOnly = await get("/accounts", { cookie: other.cookie });
    expect(sessionOnly.status).toBe(401);
    expect((await problemOf(sessionOnly)).code).toBe("unauthorized");
    const both = await get("/accounts", { ...bearer(owner.read), cookie: other.cookie });
    const { accounts } = (await both.json()) as { accounts: { id: string }[] };
    expect(accounts.map((account) => account.id)).toEqual(["own-a", "own-b"]);
    // Control: the cookie is a working session; the app's pages accept it.
    const page = await exports.default.fetch(`${BASE}/`, { headers: { cookie: other.cookie } });
    expect(page.status).toBe(200);
  });

  it("refuses a member while an admin turned the API off for members, and keeps the token", async () => {
    const { read } = await tokensFor("someone@org.example");
    await setMembers("off");
    const refused = await get("/accounts", bearer(read));
    expect(refused.status).toBe(403);
    expect(await problemOf(refused)).toMatchObject({
      code: "forbidden",
      detail: en.mcp.errors.membersOff,
    });
    await setMembers("all");
    expect((await get("/accounts", bearer(read))).status).toBe(200);
  });

  it("reads events only with a credential that may, and only while the deployment offers them", async () => {
    const { read, events } = await tokensFor("owner@example.com");
    const refused = await get(`/events?${FUTURE_WINDOW}`, bearer(read));
    expect(refused.status).toBe(403);
    expect(await problemOf(refused)).toMatchObject({
      code: "forbidden",
      detail: en.api.errors.forbidden,
    });
    const off = await fetchWith({ MCP_EVENTS_ENABLED: "" }, `/events?${FUTURE_WINDOW}`, {
      headers: bearer(events),
    });
    expect(off.status).toBe(404);
    expect((await problemOf(off)).code).toBe("not_found");
    expect((await get(`/events?${FUTURE_WINDOW}`, bearer(events))).status).toBe(200);
  });

  it("answers 404 for every path, the document included, while MCP_ENABLED is off", async () => {
    const { read } = await tokensFor("owner@example.com");
    for (const path of ["/accounts", "/openapi.json", "/nothing"]) {
      const response = await fetchWith({ MCP_ENABLED: "" }, path, { headers: bearer(read) });
      expect(response.status, path).toBe(404);
      expect((await problemOf(response)).code).toBe("not_found");
    }
  });
});

describe("limits and arguments at /api/v1", () => {
  it("counts one call and its rows in the counter that MCP uses", async () => {
    const { userId, read } = await tokensFor("owner@example.com");
    await seed(userId, "count");
    expect((await get("/rules", bearer(read))).status).toBe(200);
    const afterRest = await usage(userId);
    expect(afterRest?.calls).toBe(1);
    // The reservation was settled to the rows that the call read.
    expect(afterRest?.rowsRead).toBeGreaterThan(0);
    expect(afterRest?.rowsRead).toBeLessThan(RESERVED_ROWS);
    await mcpAnswer(read, "list_rules");
    expect((await usage(userId))?.calls).toBe(2);
  });

  it("refuses a call at the daily limit with 429 and the seconds until 00:00 UTC", async () => {
    const { userId, read } = await tokensFor("owner@example.com");
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare(
      "INSERT INTO api_usage (user_id, day, calls, rows_read) VALUES (?, ?, ?, 0)",
    )
      .bind(userId, day, DAILY_TOOL_CALLS)
      .run();
    const response = await get("/accounts", bearer(read));
    expect(response.status).toBe(429);
    const wait = Number(response.headers.get("retry-after"));
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(86_400);
    expect(await problemOf(response)).toMatchObject({
      title: "Too Many Requests",
      code: "limit",
      detail: en.mcp.errors.dailyLimit,
    });
    expect((await usage(userId))?.calls).toBe(DAILY_TOOL_CALLS);
  });

  it("refuses unknown and invalid parameters before the call counts", async () => {
    const { userId, events } = await tokensFor("owner@example.com");
    const cases: [string, string][] = [
      ["/accounts?verbose=1", en.api.errors.noParameters],
      ["/accounts?__proto__=x", en.api.errors.noParameters],
      ["/accounts?__proto__=a&__proto__=b", en.api.errors.noParameters],
      ["/events?__proto__=a&__proto__=b", en.mcp.errors.eventArguments],
      ["/status?", ""],
      ["/events?from=2036-01-05", en.mcp.errors.eventArguments],
      ["/events?start=yesterday", en.mcp.errors.eventTime],
      ["/events?timeZone=Mars/Olympus", en.mcp.errors.eventZone],
      ["/events?timeZone=UTC&timeZone=Europe/Vienna", en.mcp.errors.eventArguments],
      ["/events?includeMirrors=yes", en.mcp.errors.eventArguments],
    ];
    for (const [path, detail] of cases) {
      const response = await get(path, bearer(events));
      // Control: an empty query string is no parameter.
      if (detail === "") {
        expect(response.status, path).toBe(200);
        continue;
      }
      expect(response.status, path).toBe(400);
      expect(await problemOf(response), path).toMatchObject({ code: "invalid_arguments", detail });
    }
    expect((await usage(userId))?.calls).toBe(1);
  });

  it("speaks German to a client that asks for it", async () => {
    const response = await get("/accounts", { "accept-language": "de-AT,de;q=0.9" });
    expect((await problemOf(response)).detail).toBe(de.mcp.errors.unauthorized);
  });
});

describe("paths and methods at /api/v1", () => {
  it("answers a problem, not a page, for an unknown path and for a method that writes", async () => {
    const { read, cookie } = await tokensFor("owner@example.com");
    for (const path of ["/nothing", "", "/accounts/"]) {
      const response = await get(path, bearer(read));
      expect(response.status, path).toBe(404);
      expect((await problemOf(response)).code, path).toBe("not_found");
    }
    // A cross-site POST with a session cookie meets the API's own answer, not the guard's page.
    const post = await exports.default.fetch(`${BASE}/api/v1/accounts`, {
      method: "POST",
      headers: { cookie, origin: "https://evil.example", "sec-fetch-site": "cross-site" },
    });
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET, HEAD");
    expect((await problemOf(post)).code).toBe("method_not_allowed");
  });

  it("serves the OpenAPI document without a credential, as the file holds it", async () => {
    const response = await get("/openapi.json");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(openApiFile);
    // Control: the document names every read of the catalog under its path. The writes exist
    // only with their flags, and only the documents for those name them.
    const paths = (
      openApiFile as { paths: Record<string, Record<string, { operationId: string }>> }
    ).paths;
    for (const operation of OPERATIONS.filter((op) => !op.write)) {
      expect(paths[operation.path]?.get?.operationId).toBe(operation.name);
    }
    for (const operation of OPERATIONS.filter((op) => op.write)) {
      const method = (operation.write?.method ?? "POST").toLowerCase();
      expect(paths[operation.path]?.[method]).toBeUndefined();
    }
    const writes = await fetchWith({ MCP_SYNC_WRITE_ENABLED: "1" }, "/openapi.json");
    expect(await writes.text()).toBe(
      JSON.stringify(buildOpenApiDocument(OPERATIONS, { sync: true })),
    );
  });
});

describe("the cross-site guard", () => {
  it("lets a request below /api/v1 pass, which API clients send without a session", async () => {
    const app = new Hono<AppEnv>();
    app.use("*", async (c, next) => {
      c.set("language", "en");
      await next();
    });
    app.use("*", crossSiteGuard);
    app.post("*", (c) => c.body(null, 204));
    const send = (path: string) =>
      app.request(
        path,
        {
          method: "POST",
          headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
        },
        env,
      );
    expect((await send("/api/v1/accounts")).status).toBe(204);
    // Control: the guard still refuses the same request elsewhere.
    expect((await send("/rules")).status).toBe(403);
  });
});
