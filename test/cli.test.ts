import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { environmentCredentials } from "../cli/src/credentials.ts";
import { PROBLEM_EXIT } from "../cli/src/exit-codes.ts";
import { run } from "../cli/src/run.ts";
import { createApiToken } from "../src/api-tokens";
import { addAccount, BASE, signIn } from "./helpers";

/**
 * The CLI against the real Worker: the same `run` as the `slotmirror` process, with the Worker as
 * its transport instead of the network.
 */

const toWorker = (request: Request) => exports.default.fetch(request);

async function cli(argv: string[], token: string) {
  let stdout = "";
  let stderr = "";
  const code = await run(argv, {
    credentials: environmentCredentials({ SLOTMIRROR_URL: BASE, SLOTMIRROR_TOKEN: token }),
    fetch: toWorker,
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
  });
  expect(stdout + stderr).not.toContain(token);
  return { code, stdout, stderr };
}

/** The body of a REST answer as the Worker sends it. */
async function restBody(path: string, token: string): Promise<string> {
  const response = await exports.default.fetch(`${BASE}/api/v1${path}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(response.status, path).toBe(200);
  return response.text();
}

async function setUp() {
  const { user } = await signIn("owner@example.com");
  const read = await createApiToken(env, user, { name: "read", days: 30 });
  const events = await createApiToken(env, user, { name: "events", days: 30, events: true });
  if (!read || !events) throw new Error("no token");
  await addAccount(user.id, "cli-a", "cli-a@example.com");
  await addAccount(user.id, "cli-b", "cli-b@example.com");
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO calendars (id, account_id, remote_id, name, is_default, is_source, can_edit)
       VALUES ('cli-ca', 'cli-a', 'remote-a', 'Work', 1, 1, 1),
              ('cli-cb', 'cli-b', 'remote-b', 'Home', 0, 0, 1)`,
    ),
    env.DB.prepare(
      `INSERT INTO rules (id, user_id, source_calendar_id, target_calendar_id, options)
       VALUES ('cli-rule', ?1, 'cli-ca', 'cli-cb', '{}')`,
    ).bind(user.id),
  ]);
  return { read: read.token, events: events.token };
}

beforeEach(async () => {
  await env.DB.batch(
    ["api_tokens", "api_usage", "api_usage_total", "rules", "accounts", "audit_events"].map(
      (table) => env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
});

const WINDOW = ["--from", "2036-01-05", "--to", "2036-01-06", "--time-zone", "UTC"];

describe("the CLI against the Worker", () => {
  it("prints with --json exactly the body of each REST answer", async () => {
    const { events } = await setUp();
    for (const [argv, path] of [
      [["accounts"], "/accounts"],
      [["calendars"], "/calendars"],
      [["rules"], "/rules"],
      [["status"], "/status"],
      [["events", ...WINDOW], "/events?start=2036-01-05&end=2036-01-06&timeZone=UTC"],
    ] as const) {
      const ran = await cli([...argv, "--json"], events);
      expect(ran, path).toEqual({
        code: 0,
        stdout: `${await restBody(path, events)}\n`,
        stderr: "",
      });
    }
    // Control: the answers hold the seeded data, so equal bodies are not two empty answers.
    expect((await cli(["accounts", "--json"], events)).stdout).toContain("cli-a@example.com");
  });

  it("prints the seeded data as tables", async () => {
    const { read } = await setUp();
    const accounts = await cli(["accounts"], read);
    expect(accounts.code).toBe(0);
    expect(accounts.stdout).toMatch(/^ID\s+PROVIDER\s+EMAIL/);
    expect(accounts.stdout).toContain("cli-a@example.com");
    const rules = await cli(["rules"], read);
    expect(rules.stdout).toContain("cli-rule  Work (cli-a)  Home (cli-b)  yes");
  });

  it("exits with the code of the API's refusal", async () => {
    const { read, events } = await setUp();
    // A token that may not read events.
    const forbidden = await cli(["events", ...WINDOW], read);
    expect(forbidden.code).toBe(PROBLEM_EXIT.forbidden);
    expect(forbidden.stdout).toBe("");
    expect(forbidden.stderr).toMatch(/^slotmirror: /);
    // A token that the deployment does not know.
    const unknown = await cli(["status"], "sm_pat_unknown-token-of-nobody");
    expect(unknown.code).toBe(PROBLEM_EXIT.unauthorized);
    // A window that the API refuses.
    const invalid = await cli(["events", "--from", "not a date"], events);
    expect(invalid.code).toBe(PROBLEM_EXIT.invalid_arguments);
  });
});
