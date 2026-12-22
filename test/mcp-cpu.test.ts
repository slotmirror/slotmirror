import { env } from "cloudflare:workers";
import * as permitkit from "permitkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApiToken } from "../src/api-tokens";
import { app } from "../src/app";
import { warmUp } from "../src/warm-up";
import { BASE, signIn } from "./helpers";
import { captureLogs } from "./telemetry";

// What keeps an `/mcp` request inside the 10 ms of CPU that the Free plan allows.

describe("the router of the app", () => {
  it("is ready before the first request", () => {
    // Hono's default `SmartRouter` tries its routers inside the first request instead.
    expect(app.router.name).toBe("TrieRouter");
  });
});

describe("tools/list", () => {
  afterEach(() => {
    vi.doUnmock("permitkit");
    vi.resetModules();
  });

  it("decides each permission once, although many tools share it", async () => {
    const { user } = await signIn("owner@example.com");
    const all = { freebusy: true, events: true, sync: true, eventsWrite: true };
    const created = await createApiToken(env, user, { name: "all", days: 30, ...all });
    // The test runtime loads the Worker before this file, so the mock needs a second copy of it.
    const decide = vi.fn(permitkit.decide);
    vi.doMock("permitkit", () => ({ ...permitkit, decide }));
    vi.resetModules();
    const { default: worker } = await import("../src/index");
    decide.mockClear(); // `src/permissions.ts` decides three requests while it loads.
    const response = await worker.fetch(
      new Request(`${BASE}/mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${created?.token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      { ...env, MCP_SYNC_WRITE_ENABLED: "1", MCP_EVENTS_WRITE_ENABLED: "1" },
      { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    );
    const body = (await response.json()) as { result: { tools: unknown[] } };
    expect(body.result.tools).toHaveLength(13);
    const asked = decide.mock.calls.map(([, request]) => {
      const { subject, action, resource } = request as permitkit.AccessRequest;
      return `${resource.type}:${action.name} ${subject.act ? "credential" : "role"}`;
    });
    expect(asked.toSorted()).toEqual([
      "events:read credential",
      "events:write credential",
      "freebusy:read credential",
      "mcp:read credential",
      "mcp:read role", // The route admits the user before it reads the message.
      "rules:write role",
      "sync:write credential",
    ]);
  });
});

describe("the warm-up at module load", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** The limits of module load: no random values, timers, network or answers with a body. */
  function limitToModuleLoad() {
    const refuse = (what: string) => () => {
      throw new Error(`module load allows no ${what}`);
    };
    const RealResponse = Response;
    vi.stubGlobal(
      "Response",
      class extends RealResponse {
        constructor(body?: BodyInit | null, init?: ResponseInit) {
          if (body !== null && body !== undefined) refuse("body")();
          super(body, init);
        }
      },
    );
    vi.stubGlobal("fetch", refuse("network"));
    vi.stubGlobal("setTimeout", refuse("timer"));
    vi.spyOn(crypto, "getRandomValues").mockImplementation(refuse("random values"));
    vi.spyOn(crypto, "randomUUID").mockImplementation(refuse("random values"));
  }

  it("needs nothing that module load refuses, and logs nothing", async () => {
    const logs = captureLogs();
    limitToModuleLoad();
    try {
      await expect(warmUp()).resolves.toBeUndefined();
      expect(logs.records).toEqual([]);
    } finally {
      logs.restore();
    }
  });
});
