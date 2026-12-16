import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { createApiToken, DAILY_TOOL_CALLS } from "../src/api-tokens";
import { signAccessToken } from "../src/mcp-oauth";
import worker from "../src/index";
// @ts-expect-error `?raw` imports are untyped without `vite/client`
import pinnedAnswersRaw from "./fixtures/rest-golden/answers.json?raw";
import { BASE, signIn } from "./helpers";

/**
 * The REST answers that a change of the catalog, the read model or the error catalog must keep
 * byte for byte, as `test/mcp-golden.test.ts` does for MCP. The fixture holds status, content
 * type, `WWW-Authenticate`, `Allow`, whether `Retry-After` is set, and the body of:
 * - the OpenAPI document;
 * - one successful read of each resource for admin and member, with each kind of credential;
 * - every refusal of the error catalog, in English and German;
 * - after these, the free/busy resources with MCP_FREEBUSY_ENABLED=1: a successful read for each
 *   credential, the older reads for credentials with free/busy access only, and their refusals in
 *   English and German, also the one while the flag is off.
 * A field that goes missing from an answer or from the document fails it once; the fixture changes
 * only by hand.
 */

const pinnedAnswers = pinnedAnswersRaw as string;
const RESOURCE = `${BASE}/mcp`;
const EVENTS_QUERY = "start=2036-01-05&end=2036-01-06&timeZone=UTC&accounts=nobody@example.com";

type Role = "admin" | "member";
type Credential =
  | "pat-read"
  | "pat-events"
  | "oauth-read"
  | "oauth-events"
  | "pat-freebusy"
  | "oauth-freebusy";

const EMAILS: Record<Role, string> = {
  admin: "admin@example.com",
  member: "rest-golden@org.example",
};
const CREDENTIALS = ["pat-read", "pat-events", "oauth-read", "oauth-events"] as const;
const FREEBUSY_CREDENTIALS = ["pat-freebusy", "oauth-freebusy"] as const;
const READS = ["/accounts", "/calendars", "/rules", "/status", `/events?${EVENTS_QUERY}`];
const AVAILABILITY_READS = [
  `/freebusy?${EVENTS_QUERY}`,
  `/free-time?${EVENTS_QUERY}&durationMinutes=30&workStart=09:00&workEnd=17:00&workDays=sat&workDays=sun`,
];

/** Two accounts with a calendar each and one rule between them, with fixed IDs. */
async function seedData(userId: string, prefix: string) {
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO accounts (id, user_id, provider, email)
       VALUES (?1 || '-a', ?2, 'microsoft', ?1 || '-a@example.com'),
              (?1 || '-b', ?2, 'google', ?1 || '-b@example.com')`,
    ).bind(prefix, userId),
    env.DB.prepare(
      `INSERT OR IGNORE INTO calendars (id, account_id, remote_id, name, is_default, is_source, can_edit)
       VALUES (?1 || '-ca', ?1 || '-a', 'remote-a', 'Work', 1, 1, 1),
              (?1 || '-cb', ?1 || '-b', 'remote-b', 'Home', 0, 0, 1)`,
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
  const clientId = `rest-golden-${crypto.randomUUID()}`;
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

async function credentialsFor(role: Role) {
  const { user } = await signIn(EMAILS[role]);
  await seedData(user.id, `rest-${role}`);
  const pat = async (events: boolean) => {
    const created = await createApiToken(env, user, { name: "golden", days: 30, events });
    if (!created) throw new Error("no token");
    return created.token;
  };
  const freebusy = await createApiToken(env, user, { name: "golden", days: 30, freebusy: true });
  if (!freebusy) throw new Error("no token");
  const tokens: Record<Credential, string> = {
    "pat-read": await pat(false),
    "pat-events": await pat(true),
    "oauth-read": await oauthToken(user.id, user.sessionVersion, "mcp:read"),
    "oauth-events": await oauthToken(user.id, user.sessionVersion, "mcp:read mcp:events"),
    "pat-freebusy": freebusy.token,
    "oauth-freebusy": await oauthToken(user.id, user.sessionVersion, "mcp:read mcp:freebusy"),
  };
  return { userId: user.id, tokens };
}

interface Answer {
  status: number;
  body: string;
}

async function send(
  path: string,
  options: {
    token?: string;
    language?: string;
    method?: string;
    overrides?: Partial<Env>;
  } = {},
): Promise<Answer> {
  const headers: Record<string, string> = { "accept-language": options.language ?? "en" };
  if (options.token !== undefined) headers.authorization = `Bearer ${options.token}`;
  const ctx = createExecutionContext();
  const response = await worker.fetch(
    new Request(`${BASE}/api/v1${path}`, { method: options.method ?? "GET", headers }),
    { ...env, ...options.overrides },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  const lines = [
    `Content-Type: ${response.headers.get("content-type")}`,
    ...["www-authenticate", "allow"].flatMap((name) => {
      const value = response.headers.get(name);
      return value === null ? [] : [`${name}: ${value}`];
    }),
    // The value counts down to midnight; only its presence is fixed.
    ...(response.headers.has("retry-after") ? ["retry-after: <seconds>"] : []),
  ];
  const text = await response.text();
  const body = path === "/openapi.json" ? JSON.stringify(JSON.parse(text), null, 2) : text;
  return { status: response.status, body: `${lines.join("\n")}\n${body}` };
}

async function capture(): Promise<Record<string, Answer>> {
  const answers: Record<string, Answer> = {};
  await setMembers("all");
  answers["openapi"] = await send("/openapi.json");
  const admin = await credentialsFor("admin");
  const member = await credentialsFor("member");
  for (const [role, { tokens }] of [
    ["admin", admin],
    ["member", member],
  ] as const) {
    for (const credential of CREDENTIALS) {
      for (const path of READS) {
        answers[`${role} ${credential} GET ${path}`] = await send(path, {
          token: tokens[credential],
        });
      }
    }
  }
  const token = admin.tokens["pat-events"];
  for (const language of ["en", "de"]) {
    const refusals: Record<string, Parameters<typeof send>> = {
      "no token": ["/accounts", {}],
      "unknown token": ["/accounts", { token: `sm_pat_${"A".repeat(43)}` }],
      "forged access token": ["/accounts", { token: "sm_oat_forged" }],
      "parameter of a resource without parameters": ["/rules?verbose=1", { token }],
      "unknown events parameter": ["/events?from=2036-01-05", { token }],
      "bad events time": ["/events?start=yesterday", { token }],
      "bad events zone": ["/events?timeZone=Mars/Olympus", { token }],
      "too long events window": ["/events?start=2036-01-01&end=2036-03-01", { token }],
      "events without the credential's consent": [
        `/events?${EVENTS_QUERY}`,
        { token: admin.tokens["pat-read"] },
      ],
      "events while the flag is off": [
        `/events?${EVENTS_QUERY}`,
        { token, overrides: { MCP_EVENTS_ENABLED: "" } },
      ],
      "api off": ["/accounts", { token, overrides: { MCP_ENABLED: "" } }],
      "setup not finished": ["/accounts", { token, overrides: { SESSION_SECRET: "" } }],
      "unknown path": ["/nothing", { token }],
      "write method": ["/accounts", { token, method: "DELETE" }],
    };
    for (const [key, [path, options]] of Object.entries(refusals)) {
      answers[`${language} ${key}`] = await send(path, { ...options, language });
    }
    await setMembers("off");
    answers[`${language} member while MCP is off for members`] = await send("/accounts", {
      token: member.tokens["pat-read"],
      language,
    });
    await setMembers("all");
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare(
      `INSERT INTO api_usage (user_id, day, calls, rows_read) VALUES (?1, ?2, ?3, 0)
       ON CONFLICT (user_id) DO UPDATE SET day = ?2, calls = ?3`,
    )
      .bind(member.userId, day, DAILY_TOOL_CALLS)
      .run();
    answers[`${language} daily limit`] = await send("/accounts", {
      token: member.tokens["pat-read"],
      language,
    });
    await env.DB.prepare("DELETE FROM api_usage WHERE user_id = ?").bind(member.userId).run();
  }
  // The free/busy resources come last, so that the older part of the fixture keeps its order.
  for (const [role, { tokens }] of [
    ["admin", admin],
    ["member", member],
  ] as const) {
    for (const credential of [...CREDENTIALS, ...FREEBUSY_CREDENTIALS]) {
      const paths = (FREEBUSY_CREDENTIALS as readonly Credential[]).includes(credential)
        ? [...READS, ...AVAILABILITY_READS]
        : AVAILABILITY_READS;
      for (const path of paths) {
        answers[`${role} ${credential} GET ${path}`] = await send(path, {
          token: tokens[credential],
        });
      }
    }
  }
  const freebusy = admin.tokens["pat-freebusy"];
  for (const language of ["en", "de"]) {
    const refusals: Record<string, Parameters<typeof send>> = {
      "unknown freebusy parameter": ["/freebusy?query=x", { token: freebusy }],
      "bad freebusy time": ["/freebusy?start=yesterday", { token: freebusy }],
      "too long freebusy window": [
        "/freebusy?start=2036-01-01&end=2036-03-01",
        { token: freebusy },
      ],
      "free time without duration": [`/free-time?${EVENTS_QUERY}`, { token: freebusy }],
      "free time duration out of range": [
        `/free-time?${EVENTS_QUERY}&durationMinutes=481`,
        { token: freebusy },
      ],
      "free time duration not a whole number": [
        `/free-time?${EVENTS_QUERY}&durationMinutes=30.5`,
        { token: freebusy },
      ],
      "free time with half the working hours": [
        `/free-time?${EVENTS_QUERY}&durationMinutes=30&workStart=09:00`,
        { token: freebusy },
      ],
      "free time with an unknown weekday": [
        `/free-time?${EVENTS_QUERY}&durationMinutes=30&workDays=monday`,
        { token: freebusy },
      ],
      "freebusy without the credential's consent": [
        `/freebusy?${EVENTS_QUERY}`,
        { token: admin.tokens["pat-read"] },
      ],
      "freebusy while the events flag is off": [
        `/freebusy?${EVENTS_QUERY}`,
        { token: freebusy, overrides: { MCP_EVENTS_ENABLED: "" } },
      ],
      "events with a free/busy credential": [`/events?${EVENTS_QUERY}`, { token: freebusy }],
      "freebusy while its flag is off": [
        `/freebusy?${EVENTS_QUERY}`,
        { token: freebusy, overrides: { MCP_FREEBUSY_ENABLED: "" } },
      ],
    };
    for (const [key, [path, options]] of Object.entries(refusals)) {
      answers[`${language} ${key}`] = await send(path, { ...options, language });
    }
  }
  return answers;
}

/** The fixture's text: each distinct body once, and per request its status and body index. */
function pinnable(answers: Record<string, Answer>): string {
  const bodies: string[] = [];
  const index = new Map<string, number>();
  const keyed: Record<string, [number, number]> = {};
  for (const [key, answer] of Object.entries(answers)) {
    let at = index.get(answer.body);
    if (at === undefined) {
      at = bodies.push(answer.body) - 1;
      index.set(answer.body, at);
    }
    keyed[key] = [answer.status, at];
  }
  return `${JSON.stringify({ bodies, answers: keyed }, null, 2)}\n`;
}

describe("REST golden answers", () => {
  let answers: Record<string, Answer>;

  beforeAll(async () => {
    answers = await capture();
  }, 120_000);

  it("keeps the pinned answers byte for byte for every role, credential and refusal", () => {
    // Control: the credential changes the answer of /events, so the fixture pins both.
    const events = (credential: Credential) =>
      answers[`admin ${credential} GET /events?${EVENTS_QUERY}`]?.status;
    expect(events("pat-events")).toBe(200);
    expect(events("pat-read")).toBe(403);
    expect(events("pat-freebusy")).toBe(403);
    // Control: free/busy needs a credential with free/busy or event access, and its own flag.
    const freebusy = (credential: Credential) =>
      answers[`admin ${credential} GET /freebusy?${EVENTS_QUERY}`]?.status;
    expect(freebusy("pat-read")).toBe(403);
    expect(freebusy("oauth-read")).toBe(403);
    expect(freebusy("pat-freebusy")).toBe(200);
    expect(freebusy("oauth-freebusy")).toBe(200);
    expect(freebusy("pat-events")).toBe(200);
    expect(answers["en freebusy while the events flag is off"]?.status).toBe(200);
    expect(answers["en freebusy while its flag is off"]?.status).toBe(404);
    expect(pinnable(answers)).toBe(pinnedAnswers);
  });
});
