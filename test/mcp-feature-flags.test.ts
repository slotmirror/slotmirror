import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApiToken } from "../src/api-tokens";
import worker from "../src/index";
import { BASE, signIn } from "./helpers";

const FREEBUSY_TOOLS = ["get_free_busy", "find_free_time"];
const SYNC_TOOLS = ["trigger_sync", "pause_rule", "resume_rule"];
const READ_TOOLS = ["list_accounts", "list_calendars", "list_rules", "get_sync_status"];

const BOTH: Partial<Env> = { MCP_FREEBUSY_ENABLED: "1", MCP_SYNC_WRITE_ENABLED: "1" };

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

async function toolNames(overrides: Partial<Env>, token: string): Promise<string[]> {
  const response = await fetchWith(overrides, "/mcp", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "mcp-protocol-version": "2025-11-25",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  expect(response.status).toBe(200);
  const body = (await response.json()) as { result: { tools: { name: string }[] } };
  return body.result.tools.map((tool) => tool.name);
}

async function restStatus(overrides: Partial<Env>, method: string, path: string, token: string) {
  const response = await fetchWith(overrides, `/api/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${token}` },
  });
  return response.status;
}

let token: string;

beforeEach(async () => {
  await env.DB.batch(
    ["api_tokens", "api_usage", "api_usage_total"].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
  const { user } = await signIn("owner@example.com");
  const created = await createApiToken(env, user, {
    name: "both",
    days: 30,
    freebusy: true,
    sync: true,
  });
  if (!created) throw new Error("no token");
  token = created.token;
});

describe("one credential with free/busy and sync control", () => {
  it("lists both feature sets while both flags are on", async () => {
    expect(await toolNames(BOTH, token)).toEqual([...READ_TOOLS, ...FREEBUSY_TOOLS, ...SYNC_TOOLS]);
    expect(await restStatus(BOTH, "GET", "/freebusy", token)).not.toBe(404);
    expect(await restStatus(BOTH, "POST", "/sync", token)).not.toBe(404);
  });

  it("drops only the free/busy tools and routes while MCP_FREEBUSY_ENABLED is off", async () => {
    const off = { ...BOTH, MCP_FREEBUSY_ENABLED: "" };
    expect(await toolNames(off, token)).toEqual([...READ_TOOLS, ...SYNC_TOOLS]);
    expect(await restStatus(off, "GET", "/freebusy", token)).toBe(404);
    expect(await restStatus(off, "POST", "/sync", token)).not.toBe(404);
  });

  it("drops only the sync tools and routes while MCP_SYNC_WRITE_ENABLED is off", async () => {
    const off = { ...BOTH, MCP_SYNC_WRITE_ENABLED: "" };
    expect(await toolNames(off, token)).toEqual([...READ_TOOLS, ...FREEBUSY_TOOLS]);
    expect(await restStatus(off, "POST", "/sync", token)).toBe(404);
    expect(await restStatus(off, "GET", "/freebusy", token)).not.toBe(404);
  });
});
