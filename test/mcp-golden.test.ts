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
 * byte: `tools/list` and refused or failed calls, for every combination of role, org setting,
 * credential, MCP_EVENTS_ENABLED, protocol era and language. The fixtures were captured before the
 * operation catalog and permitkit replaced the hand-written tool list and `can`.
 */

const servedSchemas = servedSchemasRaw as string;
const pinnedSchemas = pinnedSchemasRaw as string;
const pinnedAnswers = pinnedAnswersRaw as string;

const MODERN = "2026-07-28";
const RESOURCE = `${BASE}/mcp`;

type Role = "admin" | "member" | "member-mcp-off";
type Credential = "pat-read" | "pat-events" | "oauth-read" | "oauth-events";

const ROLES: readonly Role[] = ["admin", "member", "member-mcp-off"];
const CREDENTIALS: readonly Credential[] = ["pat-read", "pat-events", "oauth-read", "oauth-events"];
const EVENTS_FLAGS = ["1", ""] as const;
const ERAS = ["modern", "legacy"] as const;
const LANGUAGES = ["en", "de"] as const;

/** Calls whose answers do not touch user data, so that they stay the same across runs. */
const CALLS: readonly { key: string; method: string; params?: object }[] = [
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

const EMAILS: Record<Role, string> = {
  admin: "admin@example.com",
  member: "golden-member@org.example",
  "member-mcp-off": "golden-member@org.example",
};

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

async function credentialsFor(role: Role): Promise<Record<Credential, string>> {
  const { user } = await signIn(EMAILS[role]);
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

async function send(
  token: string,
  era: (typeof ERAS)[number],
  language: (typeof LANGUAGES)[number],
  events: string,
  call: (typeof CALLS)[number],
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
    authorization: `Bearer ${token}`,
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
    { ...env, MCP_EVENTS_ENABLED: events },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return { status: response.status, body: await response.text() };
}

/** Every answer, keyed by its combination, in a fixed order. */
async function capture(): Promise<Record<string, { status: number; body: string }>> {
  const answers: Record<string, { status: number; body: string }> = {};
  for (const role of ROLES) {
    await setMembers(role === "member-mcp-off" ? "off" : "all");
    const tokens = await credentialsFor(role);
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
  return answers;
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

  // 384 requests: more than the default hook timeout of 10 s on a loaded machine.
  beforeAll(async () => {
    answers = await capture();
  }, 120_000);

  it("keeps the output schemas byte for byte", () => {
    expect(servedSchemas).toBe(pinnedSchemas);
  });

  it("keeps tools/list and refused calls byte for byte for every role, credential and flag", () => {
    // Control: the credential and the flag change the list, so the fixture pins both. With the
    // flag on, a credential without event access lists fewer tools; with it off, both list the same.
    const list = (role: Role, credential: Credential, events: string) => {
      const answer = answers[`${role} ${credential} events=${events} modern en tools/list`];
      if (!answer) throw new Error(`no answer for ${role} ${credential} ${events}`);
      return answer.body;
    };
    for (const role of ["admin", "member"] as const) {
      expect(list(role, "pat-read", "1")).not.toBe(list(role, "pat-events", "1"));
      expect(list(role, "oauth-read", "1")).not.toBe(list(role, "oauth-events", "1"));
      expect(list(role, "pat-read", "off")).toBe(list(role, "pat-events", "off"));
    }
    expect(pinnable(answers)).toBe(pinnedAnswers);
  });
});
