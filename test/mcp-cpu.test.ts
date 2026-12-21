import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { decide, type AccessRequest } from "permitkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApiToken } from "../src/api-tokens";
import { app } from "../src/app";
import worker from "../src/index";
import { warmUp } from "../src/warm-up";
import { BASE, signIn } from "./helpers";
import { captureLogs } from "./telemetry";

// What keeps an `/mcp` request inside the 10 ms of CPU that the Free plan allows.

vi.mock("permitkit", async (importOriginal) => {
  const real = await importOriginal<typeof import("permitkit")>();
  return { ...real, decide: vi.fn(real.decide) };
});

type Router = typeof app.router;

/** The handlers that a router finds for a request, each with its path parameters. */
function handlersOf(router: Router, method: string, path: string) {
  const [found, values] = router.match(method, path);
  return found.map(([[handler], params]) => ({
    handler,
    params: Object.entries(params).map(([name, value]) => [
      name,
      typeof value === "number" ? values?.[value] : value,
    ]),
  }));
}

describe("the router of the app", () => {
  it("is ready before the first request", () => {
    // Hono's default `SmartRouter` tries its routers inside the first request instead.
    expect(app.router.name).toBe("TrieRouter");
  });

  it("finds the same handlers in the same order as Hono's default router", () => {
    const byDefault = new Hono().router as unknown as Router;
    for (const route of app.routes) {
      byDefault.add(route.method, route.path, [route.handler, route] as never);
    }
    const requests = app.routes
      .filter((route) => route.method !== "ALL")
      .map((route) => [route.method, route.path.replaceAll(/:[^/]+/g, "x1")] as const);
    expect(requests.length).toBeGreaterThan(50);
    for (const [method, path] of [
      ...requests,
      ["GET", "/mcp"],
      ["DELETE", "/mcp"],
      ["POST", "/mcp/below"],
      ["GET", "/no/such/page"],
    ] as const) {
      const found = handlersOf(app.router, method, path);
      expect(found.length, `${method} ${path}`).toBeGreaterThan(0);
      expect(found, `${method} ${path}`).toEqual(handlersOf(byDefault, method, path));
    }
  });
});

describe("tools/list", () => {
  it("decides each permission once, although many tools share it", async () => {
    const { user } = await signIn("owner@example.com");
    const all = { freebusy: true, events: true, sync: true, eventsWrite: true };
    const created = await createApiToken(env, user, { name: "all", days: 30, ...all });
    vi.mocked(decide).mockClear();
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
    const asked = vi.mocked(decide).mock.calls.map(([, request]) => {
      const { subject, action, resource } = request as AccessRequest;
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
