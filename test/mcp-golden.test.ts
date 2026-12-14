import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { createApiToken } from "../src/api-tokens";
import { signAccessToken } from "../src/mcp-oauth";
import worker from "../src/index";
// @ts-expect-error `?raw` imports are untyped without `vite/client`
import servedSchemasRaw from "../src/mcp-output-schemas.json?raw";
// @ts-expect-error `?raw` imports are untyped without `vite/client`
import pinnedSchemasRaw from "./fixtures/mcp-golden/output-schemas.json?raw";
// @ts-expect-error `?raw` imports are untyped without `vite/client`
import pinnedAnswersRaw from "./fixtures/mcp-golden/answers.json?raw";
import { BASE, signIn } from "./helpers";

/**
 * The MCP answers that a refactor of the tool catalog or the permission check must keep byte for
 * byte. The fixture holds status and body (plus `WWW-Authenticate` where the answer has one) of:
 * - `tools/list` and three refused calls (unknown tool, arguments to a tool without arguments, bad
 *   `list_events` arguments), for every role (admin, member; MCP for members on or off), credential
 *   (personal token or OAuth grant, with or without event access), MCP_EVENTS_ENABLED, protocol era
 *   and language;
 * - one successful call of each tool, for admin and member with an event credential, both eras;
 * - `initialize` and `server/discover` in both languages;
 * - the 401 answers without a token, with an unknown token and with a forged access token;
 * - the 404 answer while MCP_ENABLED is off;
 * - after these, the answers of the free/busy tools, keyed with MCP_FREEBUSY_ENABLED as well:
 *   `tools/list` and the refused calls for every credential with the flag on, and for credentials
 *   with free/busy access only with the flag off; a refused `find_free_time` call for every
 *   credential and flag; one successful call of each free/busy tool.
 * - after these, the answers with MCP_SYNC_WRITE_ENABLED=1: `tools/list`, `initialize` and refused
 *   calls per role and credential (with or without the sync scope), and one pause, resume and sync
 *   request of admin and member.
 * The fixture was captured on the code from before the operation catalog and permitkit, with
 * MCP_FREEBUSY_ENABLED and MCP_SYNC_WRITE_ENABLED off, as a deployment has them by default. The
 * free/busy answers came later, and the sync control answers after them.
 */

const servedSchemas = servedSchemasRaw as string;
const pinnedSchemas = pinnedSchemasRaw as string;
const pinnedAnswers = pinnedAnswersRaw as string;

const MODERN = "2026-07-28";
const RESOURCE = `${BASE}/mcp`;

type Role = "admin" | "member" | "member-mcp-off" | "admin-mcp-off";
type Credential =
  | "pat-read"
  | "pat-events"
  | "oauth-read"
  | "oauth-events"
  | "pat-freebusy"
  | "oauth-freebusy";
type FreeBusyCredential = "pat-freebusy" | "oauth-freebusy";

const ROLES: readonly Role[] = ["admin", "member", "member-mcp-off", "admin-mcp-off"];
const CREDENTIALS = ["pat-read", "pat-events", "oauth-read", "oauth-events"] as const;
const FREEBUSY_CREDENTIALS = ["pat-freebusy", "oauth-freebusy"] as const;
const EVENTS_FLAGS = ["1", ""] as const;
const FREEBUSY_FLAGS = ["1", ""] as const;
const ERAS = ["modern", "legacy"] as const;
const LANGUAGES = ["en", "de"] as const;

/** Calls whose answers do not touch user data, so that they stay the same across runs. */
interface Call {
  key: string;
  method: string;
  params?: object;
}

const CALLS: readonly Call[] = [
  { key: "tools/list", method: "tools/list" },
  { key: "call:unknown", method: "tools/call", params: { name: "no_such_tool", arguments: {} } },
  {
    key: "call:list_accounts:args",
    method: "tools/call",
    params: { name: "list_accounts", arguments: { extra: 1 } },
  },
  {
    key: "call:list_events:args",
    method: "tools/call",
    params: { name: "list_events", arguments: { from: "yesterday" } },
  },
];

/** One successful call of each tool. The events window lies in the future and matches no account. */
const SUCCESSFUL_CALLS: readonly Call[] = [
  { key: "call:list_accounts", method: "tools/call", params: { name: "list_accounts" } },
  { key: "call:list_calendars", method: "tools/call", params: { name: "list_calendars" } },
  { key: "call:list_rules", method: "tools/call", params: { name: "list_rules" } },
  { key: "call:get_sync_status", method: "tools/call", params: { name: "get_sync_status" } },
  {
    key: "call:list_events",
    method: "tools/call",
    params: {
      name: "list_events",
      arguments: {
        start: "2036-01-05",
        end: "2036-01-06",
        timeZone: "UTC",
        accounts: ["nobody@example.com"],
      },
    },
  },
];

/** A refused call of a free/busy tool: a duration below the minimum. */
const FREE_TIME_REFUSAL: Call = {
  key: "call:find_free_time:args",
  method: "tools/call",
  params: { name: "find_free_time", arguments: { durationMinutes: 2 } },
};

/**
 * One successful call of each free/busy tool, in a window in the future that matches no account.
 * 5 January 2036 is a Saturday, so the working hours leave one free stretch.
 */
const AVAILABILITY_CALLS: readonly Call[] = [
  {
    key: "call:get_free_busy",
    method: "tools/call",
    params: {
      name: "get_free_busy",
      arguments: {
        start: "2036-01-05",
        end: "2036-01-06",
        timeZone: "UTC",
        accounts: ["nobody@example.com"],
      },
    },
  },
  {
    key: "call:find_free_time",
    method: "tools/call",
    params: {
      name: "find_free_time",
      arguments: {
        start: "2036-01-05",
        end: "2036-01-06",
        timeZone: "UTC",
        accounts: ["nobody@example.com"],
        durationMinutes: 30,
        workStart: "09:00",
        workEnd: "17:00",
        workDays: ["sat", "sun"],
      },
    },
  },
];

const EMAILS: Record<Role, string> = {
  admin: "admin@example.com",
  member: "golden-member@org.example",
  "member-mcp-off": "golden-member@org.example",
  "admin-mcp-off": "admin@example.com",
};

/** Calls of the sync control tools whose answers change no data. */
const SYNC_REFUSED_CALLS: readonly Call[] = [
  { key: "tools/list", method: "tools/list" },
  {
    key: "call:pause_rule:args",
    method: "tools/call",
    params: { name: "pause_rule", arguments: { keepCopies: "yes" } },
  },
  {
    key: "call:resume_rule:unknown",
    method: "tools/call",
    params: { name: "resume_rule", arguments: { ruleId: "no-such-rule" } },
  },
  {
    key: "call:trigger_sync:unknown",
    method: "tools/call",
    params: { name: "trigger_sync", arguments: { ruleId: "no-such-rule" } },
  },
];

/** Two accounts with a calendar each and one rule between them, with fixed IDs. */
async function seedData(userId: string, prefix: string) {
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO accounts (id, user_id, provider, email)
       VALUES (?1 || '-a', ?2, 'microsoft', ?1 || '-a@example.com'),
              (?1 || '-b', ?2, 'microsoft', ?1 || '-b@example.com')`,
    ).bind(prefix, userId),
    env.DB.prepare(
      `INSERT OR IGNORE INTO calendars (id, account_id, remote_id, name)
       VALUES (?1 || '-ca', ?1 || '-a', 'remote-a', 'Work'),
              (?1 || '-cb', ?1 || '-b', 'remote-b', 'Home')`,
    ).bind(prefix),
    env.DB.prepare(
      `INSERT OR IGNORE INTO rules (id, user_id, source_calendar_id, target_calendar_id, options)
       VALUES (?1 || '-rule', ?2, ?1 || '-ca', ?1 || '-cb', '{}')`,
    ).bind(prefix, userId),
  ]);
}

async function setMembers(value: "all" | "off") {
  await env.DB.prepare("UPDATE orgs SET mcp_for_members = ? WHERE id = 'default'")
    .bind(value)
    .run();
}

/** A grant row for a client, and an access token for it, as the token endpoint issues them. */
async function oauthToken(userId: string, sessionVersion: number, scope: string) {
  const clientId = `golden-client-${crypto.randomUUID()}`;
  const grantId = crypto.randomUUID();
  const expires = new Date(Date.now() + 30 * 86_400_000).toISOString();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO oauth_clients (id, name, redirect_uris) VALUES (?, 'Golden', '[]')",
    ).bind(clientId),
    env.DB.prepare(
      `INSERT INTO oauth_grants (id, client_id, user_id, scope, resource, session_version,
                                 refresh_hash, refresh_expires_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(grantId, clientId, userId, scope, RESOURCE, sessionVersion, grantId, expires, expires),
  ]);
  return signAccessToken(env, {
    grantId,
    generation: 0,
    audience: RESOURCE,
    expiresAt: Date.now() + 3_600_000,
  });
}

async function credentialsFor(role: Role): Promise<Record<(typeof CREDENTIALS)[number], string>> {
  const { user } = await signIn(EMAILS[role]);
  await seedData(user.id, role.startsWith("admin") ? "golden-admin" : "golden-member");
  const pat = async (events: boolean) => {
    const created = await createApiToken(env, user, { name: "golden", days: 30, events });
    if (!created) throw new Error("no token");
    return created.token;
  };
  return {
    "pat-read": await pat(false),
    "pat-events": await pat(true),
    "oauth-read": await oauthToken(user.id, user.sessionVersion, "mcp:read"),
    "oauth-events": await oauthToken(user.id, user.sessionVersion, "mcp:read mcp:events"),
  };
}

/** A personal token and an OAuth grant of the role's user that may control the sync. */
async function syncCredentialsFor(role: "admin" | "member") {
  const { user } = await signIn(EMAILS[role]);
  const created = await createApiToken(env, user, { name: "golden-sync", days: 30, sync: true });
  if (!created) throw new Error("no token");
  return {
    "pat-sync": created.token,
    "oauth-sync": await oauthToken(user.id, user.sessionVersion, "mcp:read mcp:sync"),
  };
}

async function send(
  token: string | null,
  era: (typeof ERAS)[number],
  language: (typeof LANGUAGES)[number],
  events: string,
  call: Call,
  overrides: Partial<Env> = {},
) {
  const params = call.params ?? {};
  const name = (params as { name?: string }).name;
  const body =
    era === "modern"
      ? {
          jsonrpc: "2.0",
          id: 7,
          method: call.method,
          params: {
            ...params,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": MODERN,
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }
      : { jsonrpc: "2.0", id: 7, method: call.method, params };
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(token === null ? {} : { authorization: `Bearer ${token}` }),
    "accept-language": language,
    ...(era === "modern"
      ? {
          "mcp-protocol-version": MODERN,
          "mcp-method": call.method,
          ...(name ? { "mcp-name": name } : {}),
        }
      : { "mcp-protocol-version": "2025-11-25" }),
  };
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(RESOURCE, { method: "POST", headers, body: JSON.stringify(body) }),
    { ...env, MCP_EVENTS_ENABLED: events, MCP_FREEBUSY_ENABLED: "", ...overrides },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  const challenge = response.headers.get("www-authenticate");
  const text = await response.text();
  return {
    status: response.status,
    body: challenge === null ? text : `WWW-Authenticate: ${challenge}\n${text}`,
  };
}

/** Every answer, keyed by its combination, in a fixed order. */
async function capture(): Promise<Record<string, { status: number; body: string }>> {
  const answers: Record<string, { status: number; body: string }> = {};
  // A user holds at most five personal tokens, so later calls reuse these.
  const issued: Partial<Record<Role, Record<(typeof CREDENTIALS)[number], string>>> = {};
  for (const role of ROLES) {
    await setMembers(role.endsWith("mcp-off") ? "off" : "all");
    const tokens = await credentialsFor(role);
    issued[role] = tokens;
    for (const credential of CREDENTIALS) {
      for (const events of EVENTS_FLAGS) {
        for (const era of ERAS) {
          for (const language of LANGUAGES) {
            for (const call of CALLS) {
              const key = [role, credential, `events=${events || "off"}`, era, language, call.key];
              answers[key.join(" ")] = await send(tokens[credential], era, language, events, call);
            }
          }
        }
      }
    }
  }
  await setMembers("all");
  if (!issued.admin || !issued.member) throw new Error("no tokens");
  const tokens = { admin: issued.admin, member: issued.member };
  for (const role of ["admin", "member"] as const) {
    for (const credential of ["pat-events", "oauth-events"] as const) {
      for (const era of ERAS) {
        for (const call of SUCCESSFUL_CALLS) {
          const key = [role, credential, "events=1", era, "en", call.key];
          answers[key.join(" ")] = await send(tokens[role][credential], era, "en", "1", call);
        }
      }
    }
  }
  const initialize: Call = {
    key: "initialize",
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "golden", version: "1" },
    },
  };
  const discover: Call = { key: "server/discover", method: "server/discover" };
  const list: Call = { key: "tools/list", method: "tools/list" };
  for (const language of LANGUAGES) {
    const token = tokens.admin["pat-read"];
    answers[`admin pat-read legacy ${language} initialize`] = await send(
      token,
      "legacy",
      language,
      "1",
      initialize,
    );
    answers[`admin pat-read modern ${language} server/discover`] = await send(
      token,
      "modern",
      language,
      "1",
      discover,
    );
    answers[`no token ${language} tools/list`] = await send(null, "legacy", language, "1", list);
    answers[`unknown token ${language} tools/list`] = await send(
      `sm_pat_${"A".repeat(43)}`,
      "legacy",
      language,
      "1",
      list,
    );
    answers[`forged access token ${language} tools/list`] = await send(
      "sm_oat_forged",
      "legacy",
      language,
      "1",
      list,
    );
  }
  answers["admin pat-read mcp-off tools/list"] = await send(
    tokens.admin["pat-read"],
    "legacy",
    "en",
    "1",
    list,
    { MCP_ENABLED: "" },
  );
  answers["no token mcp-off tools/list"] = await send(null, "legacy", "en", "1", list, {
    MCP_ENABLED: "",
  });
  await captureAvailability(answers, tokens);
  await captureSyncControl(answers, tokens);
  return answers;
}

/**
 * The answers of the free/busy tools, after all others, so that the older part of the fixture
 * keeps its order. The free/busy credentials are issued once per user: a user holds at most five
 * personal tokens, and each role with MCP off for members is the same user as its partner.
 */
async function captureAvailability(
  answers: Record<string, { status: number; body: string }>,
  issued: Record<"admin" | "member", Record<(typeof CREDENTIALS)[number], string>>,
) {
  const freebusy: Partial<Record<"admin" | "member", Record<FreeBusyCredential, string>>> = {};
  for (const role of ["admin", "member"] as const) {
    const { user } = await signIn(EMAILS[role]);
    const created = await createApiToken(env, user, {
      name: "golden",
      days: 30,
      freebusy: true,
    });
    if (!created) throw new Error("no token");
    freebusy[role] = {
      "pat-freebusy": created.token,
      "oauth-freebusy": await oauthToken(user.id, user.sessionVersion, "mcp:read mcp:freebusy"),
    };
  }
  const tokenOf = (role: Role, credential: Credential): string => {
    const user = role.startsWith("admin") ? "admin" : "member";
    const token =
      credential === "pat-freebusy" || credential === "oauth-freebusy"
        ? freebusy[user]?.[credential]
        : issued[user][credential];
    if (!token) throw new Error(`no token for ${role} ${credential}`);
    return token;
  };
  for (const role of ROLES) {
    await setMembers(role.endsWith("mcp-off") ? "off" : "all");
    for (const credential of [...CREDENTIALS, ...FREEBUSY_CREDENTIALS]) {
      for (const freebusyFlag of FREEBUSY_FLAGS) {
        // With the flag off, the older answers of the older credentials are pinned above.
        const older = !(FREEBUSY_CREDENTIALS as readonly Credential[]).includes(credential);
        const calls = older && !freebusyFlag ? [FREE_TIME_REFUSAL] : [...CALLS, FREE_TIME_REFUSAL];
        for (const events of EVENTS_FLAGS) {
          for (const era of ERAS) {
            for (const language of LANGUAGES) {
              for (const call of calls) {
                const key = [
                  role,
                  credential,
                  `events=${events || "off"}`,
                  `freebusy=${freebusyFlag || "off"}`,
                  era,
                  language,
                  call.key,
                ];
                answers[key.join(" ")] = await send(
                  tokenOf(role, credential),
                  era,
                  language,
                  events,
                  call,
                  { MCP_FREEBUSY_ENABLED: freebusyFlag },
                );
              }
            }
          }
        }
      }
    }
  }
  await setMembers("all");
  for (const role of ["admin", "member"] as const) {
    for (const credential of ["pat-events", "oauth-events", ...FREEBUSY_CREDENTIALS] as const) {
      for (const era of ERAS) {
        for (const call of AVAILABILITY_CALLS) {
          const key = [role, credential, "events=1", "freebusy=1", era, "en", call.key];
          answers[key.join(" ")] = await send(tokenOf(role, credential), era, "en", "1", call, {
            MCP_FREEBUSY_ENABLED: "1",
          });
        }
      }
    }
  }
  // A user holds at most five personal tokens; the sync control answers after these need a slot.
  for (const user of ["admin", "member"] as const) {
    const token = freebusy[user]?.["pat-freebusy"];
    if (!token) throw new Error(`no free/busy token for ${user}`);
    await retireToken(token);
  }
}

/** Delete one personal token, as a revoke does. Throws unless exactly that token was deleted. */
async function retireToken(token: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const hash = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0"));
  const deleted = await env.DB.prepare("DELETE FROM api_tokens WHERE token_hash = ?")
    .bind(hash.join(""))
    .run();
  if (deleted.meta.changes !== 1) throw new Error("token not retired");
}

/**
 * The answers with MCP_SYNC_WRITE_ENABLED=1. Appended after the answers without it, so that the
 * fixture keeps their bodies at the same index.
 */
async function captureSyncControl(
  answers: Record<string, { status: number; body: string }>,
  tokens: Record<"admin" | "member", Record<(typeof CREDENTIALS)[number], string>>,
) {
  const on = { MCP_SYNC_WRITE_ENABLED: "1" };
  const sync: Record<"admin" | "member", Record<"pat-sync" | "oauth-sync", string>> = {
    admin: await syncCredentialsFor("admin"),
    member: await syncCredentialsFor("member"),
  };
  for (const role of ["admin", "member", "member-mcp-off"] as const) {
    await setMembers(role === "member-mcp-off" ? "off" : "all");
    const owner = role === "admin" ? "admin" : "member";
    const credentials = {
      "pat-read": tokens[owner]["pat-read"],
      "pat-sync": sync[owner]["pat-sync"],
      "oauth-sync": sync[owner]["oauth-sync"],
    };
    for (const [credential, token] of Object.entries(credentials)) {
      for (const era of ERAS) {
        for (const language of LANGUAGES) {
          for (const call of SYNC_REFUSED_CALLS) {
            const key = [role, credential, "sync=1", era, language, call.key];
            answers[key.join(" ")] = await send(token, era, language, "1", call, on);
          }
        }
      }
    }
  }
  await setMembers("all");
  const initialize: Call = {
    key: "initialize",
    method: "initialize",
    params: {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "golden", version: "1" },
    },
  };
  for (const language of LANGUAGES) {
    answers[`admin pat-sync sync=1 legacy ${language} initialize`] = await send(
      sync.admin["pat-sync"],
      "legacy",
      language,
      "1",
      initialize,
      on,
    );
  }
  // Each era pauses and resumes the rule once: modern keeps the copies, legacy removes them. One
  // sync request per user; a second within the minute would answer with the seconds left.
  for (const role of ["admin", "member"] as const) {
    const ruleId = role === "admin" ? "golden-admin-rule" : "golden-member-rule";
    for (const era of ERAS) {
      const calls: Call[] = [
        {
          key: "call:pause_rule",
          method: "tools/call",
          params: { name: "pause_rule", arguments: { ruleId, keepCopies: era === "modern" } },
        },
        {
          key: "call:resume_rule",
          method: "tools/call",
          params: { name: "resume_rule", arguments: { ruleId } },
        },
      ];
      for (const call of calls) {
        const key = [role, "pat-sync", "sync=1", era, "en", call.key];
        answers[key.join(" ")] = await send(sync[role]["pat-sync"], era, "en", "1", call, on);
      }
    }
    const trigger: Call = {
      key: "call:trigger_sync",
      method: "tools/call",
      params: { name: "trigger_sync" },
    };
    answers[`${role} oauth-sync sync=1 modern en call:trigger_sync`] = await send(
      sync[role]["oauth-sync"],
      "modern",
      "en",
      "1",
      trigger,
      on,
    );
  }
}

/** The server's version changes with each release; the fixture names it as `<version>`. */
function withoutVersion(body: string): string {
  return body.replace(/(serverInfo":\{"name":"[^"]*","version":)"[^"]*"/g, '$1"<version>"');
}

/**
 * The fixture's text: each distinct body once, and per combination its status and the index of its
 * body. The bodies stay byte for byte; the list keeps the file small.
 */
function pinnable(answers: Record<string, { status: number; body: string }>): string {
  const bodies: string[] = [];
  const index = new Map<string, number>();
  const keyed: Record<string, [number, number]> = {};
  for (const [key, raw] of Object.entries(answers)) {
    const answer = { ...raw, body: withoutVersion(raw.body) };
    let at = index.get(answer.body);
    if (at === undefined) {
      at = bodies.push(answer.body) - 1;
      index.set(answer.body, at);
    }
    keyed[key] = [answer.status, at];
  }
  return `${JSON.stringify({ bodies, answers: keyed }, null, 2)}\n`;
}

describe("MCP golden answers", () => {
  let answers: Record<string, { status: number; body: string }>;

  // About 2,000 requests without sync control and 156 with it: more than the default hook timeout
  // of 10 s on a loaded machine.
  beforeAll(async () => {
    answers = await capture();
  }, 240_000);

  it("keeps the output schemas byte for byte", () => {
    expect(servedSchemas).toBe(pinnedSchemas);
  });

  it("keeps the pinned answers byte for byte for every role, credential and flag", () => {
    // Control: the credential and the flags change the list, so the fixture pins all three. With
    // the events flag on, a credential without event access lists fewer tools. With the free/busy
    // flag on and the events flag off, an event credential lists what a free/busy credential
    // lists, and more than a plain read credential. With the free/busy flag off, a free/busy
    // credential lists what a plain read credential lists.
    const list = (role: Role, credential: Credential, events: string, freebusy = "off") => {
      const flags =
        freebusy === "off" && !FREEBUSY_CREDENTIALS.includes(credential as never)
          ? `events=${events}`
          : `events=${events} freebusy=${freebusy}`;
      const answer = answers[`${role} ${credential} ${flags} modern en tools/list`];
      if (!answer) throw new Error(`no answer for ${role} ${credential} ${flags}`);
      return answer.body;
    };
    for (const role of ["admin", "member"] as const) {
      expect(list(role, "pat-read", "1")).not.toBe(list(role, "pat-events", "1"));
      expect(list(role, "oauth-read", "1")).not.toBe(list(role, "oauth-events", "1"));
      expect(list(role, "pat-events", "off", "1")).toBe(list(role, "pat-freebusy", "off", "1"));
      expect(list(role, "pat-read", "off", "1")).not.toBe(list(role, "pat-freebusy", "off", "1"));
      expect(list(role, "oauth-events", "off", "1")).toBe(list(role, "oauth-freebusy", "off", "1"));
      expect(list(role, "pat-freebusy", "1", "off")).toBe(list(role, "pat-read", "1"));
      expect(list(role, "pat-events", "1", "1")).not.toBe(list(role, "pat-events", "1"));
    }
    expect(pinnable(answers)).toBe(pinnedAnswers);
  });

  it("lists the sync control tools only for a credential with the sync scope", () => {
    const list = (role: string, credential: string) => {
      const answer = answers[`${role} ${credential} sync=1 modern en tools/list`];
      if (!answer) throw new Error(`no answer for ${role} ${credential}`);
      return answer.body;
    };
    for (const role of ["admin", "member"]) {
      expect(list(role, "pat-sync")).toContain('"name":"pause_rule"');
      expect(list(role, "oauth-sync")).toContain('"name":"pause_rule"');
      expect(list(role, "pat-read")).not.toContain('"name":"pause_rule"');
    }
    expect(list("member-mcp-off", "pat-sync")).not.toContain('"name":"pause_rule"');
  });
});
