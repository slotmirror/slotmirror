import {
  createExecutionContext,
  runInDurableObject,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { toJSONSchema } from "zod/mini";
import { beforeEach, describe, expect, it } from "vitest";
import { OPERATIONS, type Operation } from "../src/api/operations";
import { claimSyncRequest, createApiToken, SYNC_REQUEST_INTERVAL_MS } from "../src/api-tokens";
import { de } from "../src/i18n/de";
import { en } from "../src/i18n/en";
import worker from "../src/index";
import {
  PAUSE_RULE_INPUT_SCHEMA,
  pauseRuleInput,
  RESUME_RULE_INPUT_SCHEMA,
  resumeRuleInput,
  TRIGGER_SYNC_INPUT_SCHEMA,
  triggerSyncInput,
} from "../src/mcp-sync-control";
import { pauseRuleAnswer, resumeRuleAnswer, syncRequestAnswer } from "../src/read-model";
import { addAccount, BASE, countingEnv, signIn } from "./helpers";

type Headers = Record<string, string>;

const ON: Partial<Env> = { MCP_SYNC_WRITE_ENABLED: "1" };
const WRITE_TOOLS: string[] = ["trigger_sync", "pause_rule", "resume_rule"];

/** A request with the given flags; the shared bindings keep sync control off. */
async function fetchWith(overrides: Partial<Env>, path: string, init: RequestInit = {}) {
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`${BASE}${path}`, { redirect: "manual", ...init }),
    { ...env, ...overrides },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

const bearer = (token: string): Headers => ({ authorization: `Bearer ${token}` });

function post(overrides: Partial<Env>, path: string, token?: string, body?: string) {
  return fetchWith(overrides, `/api/v1${path}`, {
    method: "POST",
    headers: {
      ...(token ? bearer(token) : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body }),
  });
}

interface ProblemBody {
  status: number;
  code: string;
  detail: string;
}

async function problemOf(response: Response): Promise<ProblemBody> {
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  return (await response.json()) as ProblemBody;
}

interface ToolResult {
  content?: { text: string }[];
  structuredContent?: unknown;
  isError?: boolean;
}

async function mcp(overrides: Partial<Env>, token: string, method: string, params: object = {}) {
  const response = await fetchWith(overrides, "/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "mcp-protocol-version": "2025-11-25",
      ...bearer(token),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as {
    result?: { tools?: { name: string; annotations: Record<string, boolean> }[] } & ToolResult;
    error?: { message: string };
  };
}

async function toolNames(overrides: Partial<Env>, token: string): Promise<string[]> {
  const body = await mcp(overrides, token, "tools/list");
  return (body.result?.tools ?? []).map((tool) => tool.name);
}

async function callTool(overrides: Partial<Env>, token: string, name: string, args: object = {}) {
  const body = await mcp(overrides, token, "tools/call", { name, arguments: args });
  return { ...body.result, unknown: body.error?.message === en.mcp.errors.unknownTool };
}

/** A user with a read token, an events token and a sync token. */
async function userWithTokens(email: string) {
  const { user, cookie } = await signIn(email);
  const make = async (name: string, scope: { events?: boolean; sync?: boolean }) => {
    const created = await createApiToken(env, user, { name, days: 30, ...scope });
    if (!created) throw new Error("no token");
    return created.token;
  };
  return {
    user,
    cookie,
    read: await make("read", {}),
    events: await make("events", { events: true }),
    sync: await make("sync", { sync: true }),
  };
}

/** Two accounts of the user, a source calendar in the first, and one enabled rule into the second. */
async function seed(userId: string, prefix: string) {
  await addAccount(userId, `${prefix}-a`, `${prefix}-a@example.com`);
  await addAccount(userId, `${prefix}-b`, `${prefix}-b@example.com`);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO calendars (id, account_id, remote_id, name, is_default, is_source, can_edit)
       VALUES (?1 || '-ca', ?1 || '-a', 'remote-a', 'Work', 1, 1, 1),
              (?1 || '-cb', ?1 || '-b', 'remote-b', 'Home', 0, 0, 1)`,
    ).bind(prefix),
    env.DB.prepare(
      `INSERT INTO rules (id, user_id, source_calendar_id, target_calendar_id, options)
       VALUES (?1 || '-rule', ?2, ?1 || '-ca', ?1 || '-cb', '{}')`,
    ).bind(prefix, userId),
  ]);
  return { ruleId: `${prefix}-rule`, target: `${prefix}-b` };
}

async function enabledOf(ruleId: string) {
  const row = await env.DB.prepare("SELECT enabled FROM rules WHERE id = ?")
    .bind(ruleId)
    .first<{ enabled: number }>();
  return row?.enabled;
}

async function auditOf(ruleId: string) {
  const { results } = await env.DB.prepare(
    "SELECT kind, account_id AS accountId, detail FROM audit_events WHERE rule_id = ? ORDER BY id",
  )
    .bind(ruleId)
    .all<{ kind: string; accountId: string; detail: string }>();
  return results.map((row) => ({ ...row, detail: JSON.parse(row.detail) as object }));
}

async function removalsOf(accountId: string) {
  return runInDurableObject(env.ACCOUNT_SYNC.getByName(accountId), (_instance, state) =>
    state.storage.get<{ ruleId: string; remoteCalendarId: string }[]>("removalQueue"),
  );
}

async function syncRequestedOf(accountId: string) {
  return runInDurableObject(env.ACCOUNT_SYNC.getByName(accountId), (_instance, state) =>
    state.storage.get<boolean>("fullCycleRequested"),
  );
}

beforeEach(async () => {
  await env.DB.batch(
    ["api_tokens", "api_usage", "api_usage_total", "rules", "accounts", "audit_events"].map(
      (table) => env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
  await env.DB.prepare("UPDATE orgs SET mcp_for_members = 'all' WHERE id = 'default'").run();
});

describe("sync control while the deployment does not offer it", () => {
  it("has no tools and no routes, also for a credential with the sync scope", async () => {
    const { sync, user } = await userWithTokens("owner@example.com");
    const { ruleId } = await seed(user.id, "off");
    const names = await toolNames({}, sync);
    // Control: the credential works and sees the read tools.
    expect(names).toContain("list_rules");
    expect(names.filter((name) => WRITE_TOOLS.includes(name))).toEqual([]);
    expect((await callTool({}, sync, "pause_rule", { ruleId })).unknown).toBe(true);

    for (const path of ["/sync", `/rules/${ruleId}/pause`, `/rules/${ruleId}/resume`]) {
      for (const token of [sync, undefined]) {
        const response = await post({}, path, token);
        expect(response.status, path).toBe(404);
        expect((await problemOf(response)).code).toBe("not_found");
      }
    }
    expect(await enabledOf(ruleId)).toBe(1);
    expect(await auditOf(ruleId)).toEqual([]);

    const openapi = (await (await fetchWith({}, "/api/v1/openapi.json")).json()) as {
      paths: Record<string, object>;
    };
    expect(Object.keys(openapi.paths)).toContain("/rules");
    expect(Object.values(openapi.paths).some((path) => "post" in path)).toBe(false);
  });
});

describe("permissions", () => {
  it("offers the tools only to a credential with the sync scope", async () => {
    const { read, events, sync } = await userWithTokens("owner@example.com");
    expect((await toolNames(ON, read)).filter((name) => WRITE_TOOLS.includes(name))).toEqual([]);
    expect((await toolNames(ON, events)).filter((name) => WRITE_TOOLS.includes(name))).toEqual([]);
    expect((await toolNames(ON, sync)).filter((name) => WRITE_TOOLS.includes(name))).toEqual(
      WRITE_TOOLS,
    );
  });

  it("refuses a write with a read credential, and changes nothing", async () => {
    const { read, events, user } = await userWithTokens("owner@example.com");
    const { ruleId, target } = await seed(user.id, "scope");
    for (const token of [read, events]) {
      const response = await post(ON, `/rules/${ruleId}/pause`, token);
      expect(response.status).toBe(403);
      const body = await problemOf(response);
      expect(body.code).toBe("forbidden");
      expect(body.detail).toBe(en.api.errors.forbiddenWrite);
      expect((await post(ON, "/sync", token)).status).toBe(403);
      const call = await callTool(ON, token, "pause_rule", { ruleId });
      expect(call.unknown).toBe(true);
    }
    expect(await enabledOf(ruleId)).toBe(1);
    expect(await auditOf(ruleId)).toEqual([]);
    expect(await removalsOf(target)).toBeUndefined();
  });

  it("asks for a bearer token before anything else", async () => {
    const response = await post(ON, "/sync");
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("Bearer");
  });

  it("treats a rule of another user as unknown", async () => {
    const owner = await userWithTokens("owner@example.com");
    const other = await signIn("other@elsewhere.org");
    const { ruleId, target } = await seed(other.user.id, "foreign");
    for (const path of [`/rules/${ruleId}/pause`, `/rules/${ruleId}/resume`]) {
      const response = await post(ON, path, owner.sync);
      expect(response.status, path).toBe(404);
      expect((await problemOf(response)).detail).toBe(en.mcp.errors.unknownRule);
    }
    const sync = await post(ON, "/sync", owner.sync, JSON.stringify({ ruleId }));
    expect(sync.status).toBe(404);
    const call = await callTool(ON, owner.sync, "pause_rule", { ruleId });
    expect(call.unknown).toBe(false);
    expect(call.isError).toBe(true);
    expect(call.content?.[0]?.text).toBe(en.mcp.errors.unknownRule);
    expect(await enabledOf(ruleId)).toBe(1);
    expect(await auditOf(ruleId)).toEqual([]);
    expect(await removalsOf(target)).toBeUndefined();
    expect(await syncRequestedOf(target)).toBeUndefined();
  });

  it("pairs pause and resume with the role permission of the rules page", () => {
    const byName = new Map<string, Operation>(OPERATIONS.map((op) => [op.name, op]));
    expect(byName.get("pause_rule")?.roleAlsoNeeds).toBe("rules:write");
    expect(byName.get("resume_rule")?.roleAlsoNeeds).toBe("rules:write");
    // The run button of the rules page needs it too.
    expect(byName.get("trigger_sync")?.roleAlsoNeeds).toBe("rules:write");
    for (const name of WRITE_TOOLS) expect(byName.get(name)?.permission).toBe("sync:write");
    // Every other operation reads, or writes events with a permission of its own.
    expect(
      OPERATIONS.filter((op) => op.write && op.permission === "sync:write").map((op) => op.name),
    ).toEqual(WRITE_TOOLS);
    expect(
      OPERATIONS.filter((op) => op.write && op.permission !== "sync:write").map((op) => op.name),
    ).toEqual(["create_event", "update_event", "delete_event"]);
  });
});

describe("pause_rule", () => {
  it("pauses a rule and queues the removal of its copies by default", async () => {
    const { sync, user } = await userWithTokens("owner@example.com");
    const { ruleId, target } = await seed(user.id, "pause");
    const response = await post(ON, `/rules/${ruleId}/pause`, sync);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ruleId,
      enabled: false,
      changed: true,
      copies: "removal_queued",
    });
    expect(await enabledOf(ruleId)).toBe(0);
    // The rule is off before the job exists, so a resume before the first attempt keeps the copies.
    expect(await removalsOf(target)).toEqual([
      expect.objectContaining({ ruleId, remoteCalendarId: "remote-b", ruleStored: true }),
    ]);
    expect(await auditOf(ruleId)).toEqual([
      {
        kind: "rule_paused",
        accountId: target,
        detail: {
          choice: "off",
          previousChoice: "busy",
          previousMarkPrivate: true,
          fromAccount: "pause-a",
          cleanup: "queued",
        },
      },
    ]);
  });

  it("keeps the copies with keepCopies, as a pause on the rules page does", async () => {
    const { sync, user, cookie } = await userWithTokens("owner@example.com");
    const { ruleId, target } = await seed(user.id, "keep");
    const answer = await callTool(ON, sync, "pause_rule", { ruleId, keepCopies: true });
    expect(answer.isError).toBeUndefined();
    expect(answer.structuredContent).toEqual({
      ruleId,
      enabled: false,
      changed: true,
      copies: "kept",
    });
    expect(await enabledOf(ruleId)).toBe(0);
    expect(await removalsOf(target)).toBeUndefined();
    const viaApi = await auditOf(ruleId);
    expect(viaApi).toEqual([
      {
        kind: "rule_paused",
        accountId: target,
        detail: {
          choice: "off",
          previousChoice: "busy",
          previousMarkPrivate: true,
          fromAccount: "keep-a",
          cleanup: "none",
        },
      },
    ]);

    // The rules page writes the same row for the same change.
    const { ruleId: webRule } = await seed(user.id, "web");
    const web = await fetchWith({}, `/rules/${webRule}/pause`, {
      method: "POST",
      headers: { cookie, origin: BASE },
    });
    expect(web.status).toBe(302);
    const viaPage = await auditOf(webRule);
    expect(viaPage.map((row) => [row.kind, row.detail])).toEqual([
      ["rule_paused", { ...viaApi[0]?.detail, fromAccount: "web-a" }],
    ]);
  });

  it("removes the copies of a rule that is paused already, without a second pause", async () => {
    const { sync, user } = await userWithTokens("owner@example.com");
    const { ruleId, target } = await seed(user.id, "again");
    await env.DB.prepare("UPDATE rules SET enabled = 0 WHERE id = ?").bind(ruleId).run();
    const kept = await post(ON, `/rules/${ruleId}/pause`, sync, '{"keepCopies":true}');
    expect(await kept.json()).toEqual({ ruleId, enabled: false, changed: false, copies: "kept" });
    expect(await auditOf(ruleId)).toEqual([]);

    const removed = await post(ON, `/rules/${ruleId}/pause`, sync);
    expect(await removed.json()).toEqual({
      ruleId,
      enabled: false,
      changed: false,
      copies: "removal_queued",
    });
    expect(await removalsOf(target)).toEqual([expect.objectContaining({ ruleId })]);
    expect(await auditOf(ruleId)).toEqual([
      {
        kind: "rule_updated",
        accountId: target,
        detail: { choice: "off", previousChoice: "off", cleanup: "queued", fromAccount: "again-a" },
      },
    ]);
  });

  it("refuses a body that is not a JSON object or names the rule again", async () => {
    const { sync, user } = await userWithTokens("owner@example.com");
    const { ruleId } = await seed(user.id, "body");
    for (const body of ["[]", "not json", '{"ruleId":"other"}', '{"keepCopies":"yes"}']) {
      const response = await post(ON, `/rules/${ruleId}/pause`, sync, body);
      expect(response.status, body).toBe(400);
      expect((await problemOf(response)).code).toBe("invalid_arguments");
    }
    expect(await enabledOf(ruleId)).toBe(1);
    const get = await fetchWith(ON, `/api/v1/rules/${ruleId}/pause`, { headers: bearer(sync) });
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toBe("POST");
  });
});

describe("resume_rule", () => {
  it("turns a paused rule on, writes the audit row and asks its target account for a sync", async () => {
    const { sync, user } = await userWithTokens("owner@example.com");
    const { ruleId, target } = await seed(user.id, "resume");
    await env.DB.prepare("UPDATE rules SET enabled = 0 WHERE id = ?").bind(ruleId).run();
    const response = await post(ON, `/rules/${ruleId}/resume`, sync);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ruleId,
      enabled: true,
      changed: true,
      syncRequested: true,
    });
    expect(await enabledOf(ruleId)).toBe(1);
    expect(await syncRequestedOf(target)).toBe(true);
    // The resume took the user's sync request of this minute.
    expect((await post(ON, "/sync", sync)).status).toBe(429);
    expect(await auditOf(ruleId)).toEqual([
      {
        kind: "rule_enabled",
        accountId: target,
        detail: {
          choice: "busy",
          markPrivate: true,
          previousChoice: "off",
          fromAccount: "resume-a",
        },
      },
    ]);
  });

  it("turns a rule on within a minute of a sync request, and leaves its sync to the cron", async () => {
    const { sync, user, cookie } = await userWithTokens("owner@example.com");
    await seed(user.id, "first");
    const { ruleId, target } = await seed(user.id, "late");
    const { ruleId: clicked, target: clickedTarget } = await seed(user.id, "click");
    await env.DB.prepare("UPDATE rules SET enabled = 0 WHERE id IN (?, ?)")
      .bind(ruleId, clicked)
      .run();
    expect((await post(ON, "/sync", sync)).status).toBe(200);

    const response = await post(ON, `/rules/${ruleId}/resume`, sync);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      ruleId,
      enabled: true,
      changed: true,
      syncRequested: false,
    });
    expect(await enabledOf(ruleId)).toBe(1);
    expect(await syncRequestedOf(target)).toBeUndefined();

    // A click on the rules page has no such minute.
    const web = await fetchWith({}, `/rules/${clicked}/enable`, {
      method: "POST",
      headers: { cookie, origin: BASE },
    });
    expect(web.status).toBe(302);
    expect(await syncRequestedOf(clickedTarget)).toBe(true);
  });

  it("leaves a running rule as it is", async () => {
    const { sync, user } = await userWithTokens("owner@example.com");
    const { ruleId, target } = await seed(user.id, "running");
    const answer = await callTool(ON, sync, "resume_rule", { ruleId });
    expect(answer.structuredContent).toEqual({
      ruleId,
      enabled: true,
      changed: false,
      syncRequested: false,
    });
    expect(await auditOf(ruleId)).toEqual([]);
    expect(await syncRequestedOf(target)).toBeUndefined();
  });
});

describe("trigger_sync", () => {
  it("asks the target accounts for a sync at most once a minute per user", async () => {
    const { sync, user } = await userWithTokens("owner@example.com");
    const { target } = await seed(user.id, "trigger");
    const first = await post(ON, "/sync", sync);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ requested: [target], failed: [], truncated: false });
    expect(await syncRequestedOf(target)).toBe(true);
    expect(await syncRequestedOf("trigger-a")).toBeUndefined();

    const second = await post(ON, "/sync", sync);
    expect(second.status).toBe(429);
    const wait = Number(second.headers.get("retry-after"));
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(wait).toBeLessThanOrEqual(60);
    const body = await problemOf(second);
    expect(body.code).toBe("limit");
    expect(body.detail).toBe(en.mcp.errors.syncThrottled(wait));

    const call = await callTool(ON, sync, "trigger_sync");
    expect(call.isError).toBe(true);
    expect(call.content?.[0]?.text).toMatch(/^A sync was requested less than a minute ago/);
  });

  it("spends no request of the minute on an unknown rule or a user without rules", async () => {
    const { sync, user } = await userWithTokens("owner@example.com");
    const empty = await post(ON, "/sync", sync);
    expect(await empty.json()).toEqual({ requested: [], failed: [], truncated: false });
    const unknown = await post(ON, "/sync", sync, '{"ruleId":"nope"}');
    expect(unknown.status).toBe(404);
    const { ruleId, target } = await seed(user.id, "spend");
    const one = await post(ON, "/sync", sync, JSON.stringify({ ruleId }));
    expect(await one.json()).toEqual({ requested: [target], failed: [], truncated: false });
  });

  it("skips paused rules", async () => {
    const { sync, user } = await userWithTokens("owner@example.com");
    const { ruleId, target } = await seed(user.id, "skip");
    await env.DB.prepare("UPDATE rules SET enabled = 0 WHERE id = ?").bind(ruleId).run();
    const answer = await callTool(ON, sync, "trigger_sync");
    expect(answer.structuredContent).toEqual({ requested: [], failed: [], truncated: false });
    expect(await syncRequestedOf(target)).toBeUndefined();
  });
});

describe("the Free plan budget", () => {
  it("asks at most 25 accounts and stays under 50 subrequests in one request", async () => {
    const { sync, user } = await userWithTokens("owner@example.com");
    await addAccount(user.id, "many-src", "many-src@example.com");
    const targets = Array.from({ length: 26 }, (_, i) => `many-${String(i).padStart(2, "0")}`);
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO calendars (id, account_id, remote_id, name, is_default, is_source, can_edit)
         VALUES ('many-src-c', 'many-src', 'remote-src', 'Work', 1, 1, 1)`,
      ),
      ...targets.flatMap((id) => [
        env.DB.prepare(
          "INSERT INTO accounts (id, user_id, provider, email) VALUES (?, ?, 'microsoft', ?)",
        ).bind(id, user.id, `${id}@example.com`),
        env.DB.prepare(
          `INSERT INTO calendars (id, account_id, remote_id, name, is_default, is_source, can_edit)
           VALUES (?1 || '-c', ?1, 'remote', 'Home', 1, 0, 1)`,
        ).bind(id),
        env.DB.prepare(
          `INSERT INTO rules (id, user_id, source_calendar_id, target_calendar_id, options)
           VALUES (?1 || '-rule', ?2, 'many-src-c', ?1 || '-c', '{}')`,
        ).bind(id, user.id),
      ]),
    ]);
    const counting = countingEnv();
    const ctx = createExecutionContext();
    const response = await worker.fetch(
      new Request(`${BASE}/api/v1/sync`, { method: "POST", headers: bearer(sync) }),
      { ...counting.env, ...ON },
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(await response.json()).toEqual({
      requested: targets.slice(0, 25),
      failed: [],
      truncated: true,
    });
    expect(counting.counts.durable).toHaveLength(25);
    expect(counting.counts.d1 + counting.counts.durable.length).toBeLessThan(50);
  });
});

describe("the sync request throttle", () => {
  it("allows one request per user per minute", async () => {
    const { user } = await signIn("owner@example.com");
    const other = await signIn("other@elsewhere.org");
    await env.DB.prepare(
      "INSERT INTO api_usage (user_id, day) VALUES (?, '2036-01-05'), (?, '2036-01-05')",
    )
      .bind(user.id, other.user.id)
      .run();
    const now = Date.parse("2036-01-05T12:00:00.000Z");
    expect(await claimSyncRequest(env.DB, user.id, now)).toEqual({ claimed: true });
    expect(await claimSyncRequest(env.DB, user.id, now + 15_000)).toEqual({
      claimed: false,
      retryAfterSeconds: 45,
    });
    expect(await claimSyncRequest(env.DB, other.user.id, now + 15_000)).toEqual({ claimed: true });
    expect(await claimSyncRequest(env.DB, user.id, now + SYNC_REQUEST_INTERVAL_MS)).toEqual({
      claimed: true,
    });
  });
});

describe("the tool descriptions", () => {
  it("describe both choices of keepCopies in plain words", () => {
    expect(en.mcp.tools.pause_rule).toContain("`keepCopies` false");
    expect(en.mcp.tools.pause_rule).toContain("`keepCopies` true");
    expect(de.mcp.tools.pause_rule).toContain("`keepCopies` false");
    expect(de.mcp.tools.pause_rule).toContain("`keepCopies` true");
    const keepCopies = PAUSE_RULE_INPUT_SCHEMA.properties.keepCopies;
    expect(keepCopies.description).toMatch(/remove/i);
  });

  it("mark pause_rule as destructive and only the sync tools as writes", async () => {
    const { sync } = await userWithTokens("owner@example.com");
    const body = await mcp(ON, sync, "tools/list");
    const annotations = new Map(
      (body.result?.tools ?? []).map((tool) => [tool.name, tool.annotations]),
    );
    expect(annotations.get("pause_rule")).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: true,
    });
    expect(annotations.get("trigger_sync")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
    expect(annotations.get("list_rules")?.readOnlyHint).toBe(true);
  });

  it("match the arguments that the parsers accept", () => {
    // The served schemas add a description per argument; the parsers carry none.
    const withoutDescriptions = (schema: object) =>
      JSON.parse(
        JSON.stringify(schema, (key, value: unknown) =>
          key === "description" ? undefined : value,
        ),
      ) as object;
    expect(toJSONSchema(triggerSyncInput)).toEqual(withoutDescriptions(TRIGGER_SYNC_INPUT_SCHEMA));
    expect(toJSONSchema(pauseRuleInput)).toEqual(withoutDescriptions(PAUSE_RULE_INPUT_SCHEMA));
    expect(toJSONSchema(resumeRuleInput)).toEqual(withoutDescriptions(RESUME_RULE_INPUT_SCHEMA));
  });

  it("serve output schemas that equal the answer shapes of the read model", async () => {
    const { sync } = await userWithTokens("owner@example.com");
    const body = await mcp(ON, sync, "tools/list");
    const served = Object.fromEntries(
      ((body.result?.tools ?? []) as { name: string; outputSchema?: unknown }[])
        .filter((tool) => WRITE_TOOLS.includes(tool.name))
        .map((tool) => [tool.name, tool.outputSchema]),
    );
    expect(served).toEqual({
      trigger_sync: toJSONSchema(syncRequestAnswer, { io: "output" }),
      pause_rule: toJSONSchema(pauseRuleAnswer, { io: "output" }),
      resume_rule: toJSONSchema(resumeRuleAnswer, { io: "output" }),
    });
  });
});
