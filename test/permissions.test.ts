import { describe, expect, it } from "vitest";
import { app, permissionGate } from "../src/app";
import type { Credential } from "../src/api/authenticate";
import {
  ACTIONS,
  can,
  parseMcpForMembers,
  scopePermissions,
  type Action,
  type McpForMembers,
} from "../src/permissions";
import { ROUTE_NEEDS } from "../src/route-permissions";
import type { Role } from "../src/access";
import { captureLogs } from "./telemetry";

/**
 * The expected grants, written out by hand so that a change to the mapping shows here. Columns:
 * member with MCP off, member with MCP for all members, admin (the setting does not matter).
 */
const EXPECTED: Record<Action, [boolean, boolean, boolean]> = {
  "accounts:read": [true, true, true],
  "accounts:write": [true, true, true],
  "rules:read": [true, true, true],
  "rules:write": [true, true, true],
  "activity:read": [true, true, true],
  "account:delete": [true, true, true],
  "tokens:read": [true, true, true],
  "tokens:create": [false, true, true],
  "tokens:revoke": [true, true, true],
  "apps:connect": [false, true, true],
  "mcp:read": [false, true, true],
  "mcp:write": [false, false, false],
  // The role allows it; the credential and MCP_EVENTS_ENABLED decide too (`scopePermissions`).
  "events:read": [false, true, true],
  // The role allows it; the credential decides too. No deployment flag: answers hold times only.
  "freebusy:read": [false, true, true],
  // The role allows it; the credential and MCP_SYNC_WRITE_ENABLED decide too.
  "sync:write": [false, true, true],
  // The role allows it; the credential, MCP_EVENTS_WRITE_ENABLED and the calendar decide too.
  "events:write": [false, true, true],
  "users:read": [false, false, true],
  "users:manage": [false, false, true],
  "org:audit": [false, false, true],
  "org:operate": [false, false, true],
  "org:policy": [false, false, true],
  "dev:tools": [false, false, true],
};

describe("can", () => {
  it("covers every action of the catalog in the expected table", () => {
    expect(Object.keys(EXPECTED).sort()).toEqual([...ACTIONS].sort());
  });

  const principals: [string, Role, McpForMembers, 0 | 1 | 2][] = [
    ["member, MCP off", "member", "off", 0],
    ["member, MCP for members", "member", "all", 1],
    ["admin, MCP off for members", "admin", "off", 2],
    ["admin, MCP for members", "admin", "all", 2],
  ];
  for (const [label, role, mcpForMembers, column] of principals) {
    it(`grants the expected actions to a ${label}`, () => {
      const actual = Object.fromEntries(
        ACTIONS.map((action) => [
          action,
          can({ id: "user-1", orgId: "default", role, mcpForMembers }, action),
        ]),
      );
      const expected = Object.fromEntries(
        ACTIONS.map((action) => [action, EXPECTED[action][column]]),
      );
      expect(actual).toEqual(expected);
    });
  }

  it("lets a credential narrow the role, never widen it", () => {
    const credential = (scope: string): Credential => ({
      kind: "api_token",
      id: "token-1",
      scopes: scope.split(" "),
      expiresAt: "2036-01-01T00:00:00.000Z",
    });
    const allows = (role: Role, mcpForMembers: McpForMembers, scope: string, action: Action) =>
      can({ id: "user-1", orgId: "default", role, mcpForMembers }, action, credential(scope));
    expect(allows("admin", "off", "read", "mcp:read")).toBe(true);
    expect(allows("admin", "off", "read", "events:read")).toBe(false);
    expect(allows("admin", "off", "read events", "events:read")).toBe(true);
    expect(allows("member", "off", "read events", "mcp:read")).toBe(false);
    expect(allows("admin", "off", "read", "freebusy:read")).toBe(false);
    expect(allows("admin", "off", "read freebusy", "freebusy:read")).toBe(true);
    expect(allows("admin", "off", "read freebusy", "events:read")).toBe(false);
    expect(allows("admin", "off", "read events", "freebusy:read")).toBe(true);
    expect(allows("member", "off", "read freebusy", "freebusy:read")).toBe(false);
    // A credential carries only MCP actions, also for an admin.
    expect(allows("admin", "all", "read events", "users:read")).toBe(false);
    expect(allows("admin", "all", "read events", "mcp:write")).toBe(false);
    // A read never grants a write: only the sync scope does.
    expect(allows("admin", "all", "read", "sync:write")).toBe(false);
    expect(allows("admin", "all", "read events", "sync:write")).toBe(false);
    expect(allows("admin", "all", "read sync", "sync:write")).toBe(true);
    expect(allows("admin", "all", "mcp:read mcp:sync", "sync:write")).toBe(true);
    expect(allows("member", "off", "read sync", "sync:write")).toBe(false);
    // The sync scope grants no read beyond its own: events stay a choice of their own.
    expect(allows("admin", "all", "read sync", "events:read")).toBe(false);
    // A credential with the sync scope still carries no web action, such as rules:write.
    expect(allows("admin", "all", "read sync", "rules:write")).toBe(false);
    // Event writes come only from their own word or scope, never from a read or the sync scope.
    expect(allows("admin", "all", "read events", "events:write")).toBe(false);
    expect(allows("admin", "all", "read sync", "events:write")).toBe(false);
    expect(allows("admin", "all", "mcp:read mcp:events mcp:sync", "events:write")).toBe(false);
    expect(allows("admin", "all", "read events:write", "events:write")).toBe(true);
    expect(allows("admin", "all", "mcp:read mcp:events:write", "events:write")).toBe(true);
    expect(allows("member", "all", "read events:write", "events:write")).toBe(true);
    expect(allows("member", "off", "read events:write", "events:write")).toBe(false);
    // The write scope grants no read of events and no sync control.
    expect(allows("admin", "all", "read events:write", "events:read")).toBe(false);
    expect(allows("admin", "all", "read events:write", "sync:write")).toBe(false);
  });

  it("reads the permissions of a stored scope", () => {
    expect(scopePermissions(["read"])).toEqual(["mcp:read"]);
    expect(scopePermissions(["read", "events"])).toEqual([
      "mcp:read",
      "events:read",
      "freebusy:read",
    ]);
    expect(scopePermissions(["mcp:read", "mcp:events"])).toEqual([
      "mcp:read",
      "events:read",
      "freebusy:read",
    ]);
    expect(scopePermissions(["read", "freebusy"])).toEqual(["mcp:read", "freebusy:read"]);
    expect(scopePermissions(["mcp:read", "mcp:freebusy"])).toEqual(["mcp:read", "freebusy:read"]);
    expect(scopePermissions(["read", "freebusy", "events"])).toEqual([
      "mcp:read",
      "events:read",
      "freebusy:read",
    ]);
    expect(scopePermissions(["read", "sync"])).toEqual(["mcp:read", "sync:write"]);
    expect(scopePermissions(["mcp:read", "mcp:sync"])).toEqual(["mcp:read", "sync:write"]);
    expect(scopePermissions(["read", "events", "sync"])).toEqual([
      "mcp:read",
      "events:read",
      "freebusy:read",
      "sync:write",
    ]);
    // Free/busy and sync control are independent: neither implies the other.
    expect(scopePermissions(["read", "freebusy", "sync"])).toEqual([
      "mcp:read",
      "freebusy:read",
      "sync:write",
    ]);
    expect(scopePermissions(["mcp:read", "mcp:freebusy", "mcp:sync"])).toEqual([
      "mcp:read",
      "freebusy:read",
      "sync:write",
    ]);
    expect(scopePermissions(["sync"])).toEqual(["sync:write"]);
    expect(scopePermissions(["read", "events", "events:write"])).toEqual([
      "mcp:read",
      "events:read",
      "freebusy:read",
      "events:write",
    ]);
    expect(scopePermissions(["mcp:read", "mcp:events:write"])).toEqual([
      "mcp:read",
      "events:write",
    ]);
    // Neither the bare word "write" nor a prefix of the scope carries event writes.
    expect(scopePermissions(["events:wri", "mcp:events:writes"])).toEqual([]);
    expect(scopePermissions(["write"])).toEqual([]);
    expect(scopePermissions(["mcp:write"])).toEqual([]);
  });

  it("reads an unknown stored setting as off", () => {
    expect(parseMcpForMembers("all")).toBe("all");
    expect(parseMcpForMembers("off")).toBe("off");
    expect(parseMcpForMembers("ALL")).toBe("off");
    expect(parseMcpForMembers(null)).toBe("off");
    expect(parseMcpForMembers(1)).toBe("off");
  });
});

describe("refused decisions", () => {
  it("denies a value that permitkit refuses and logs only the reason", () => {
    const logs = captureLogs();
    try {
      const user = {
        id: "user-1",
        orgId: "default",
        role: "admin" as const,
        mcpForMembers: "all" as const,
      };
      // Control: the same user in a valid org is allowed and logs nothing.
      expect(can(user, "accounts:read")).toBe(true);
      expect(logs.find("permissions.decision_refused")).toEqual([]);
      expect(can({ ...user, orgId: "" }, "accounts:read")).toBe(false);
      expect(can(user, "nope:read" as Action)).toBe(false);
      const refused = logs.find("permissions.decision_refused");
      expect(refused.map((record) => record.fields)).toEqual([
        { reason: "invalid_request" },
        { reason: "unknown_permission" },
      ]);
      expect(JSON.stringify(refused)).not.toContain("user-1");
    } finally {
      logs.restore();
    }
  });
});

describe("route needs", () => {
  // `use()` registers middleware with method "ALL"; the app has no `all()` route after the session.
  const registered = [
    ...new Set(app.routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${r.path}`)),
  ].sort();

  it("names an action or 'public' for every route of the app", () => {
    const missing = registered.filter((route) => !(route in ROUTE_NEEDS));
    expect(missing).toEqual([]);
  });

  it("names no route that the app does not have", () => {
    const stale = Object.keys(ROUTE_NEEDS).filter((route) => !registered.includes(route));
    expect(stale).toEqual([]);
  });

  it("registers every route after the permission gate, except those with their own check", () => {
    const gate = app.routes.findIndex((route) => route.handler === permissionGate);
    expect(gate).toBeGreaterThan(0);
    const before = [
      ...new Set(
        app.routes
          .slice(0, gate)
          .filter((route) => route.method !== "ALL")
          .map((route) => `${route.method} ${route.path}`),
      ),
    ].sort();
    // Each of these checks its own credential: a webhook signature, a token, an OAuth client.
    expect(before).toEqual(
      [
        "GET /api/v1/accounts",
        "GET /api/v1/calendars",
        "GET /api/v1/events",
        "GET /api/v1/free-time",
        "GET /api/v1/freebusy",
        "GET /api/v1/openapi.json",
        "GET /api/v1/rules",
        "GET /api/v1/status",
        "POST /api/v1/rules/:ruleId/pause",
        "POST /api/v1/rules/:ruleId/resume",
        "POST /api/v1/sync",
        "POST /api/v1/events",
        "PATCH /api/v1/events/:eventId",
        "DELETE /api/v1/events/:eventId",
        "GET /.well-known/oauth-authorization-server",
        "GET /.well-known/oauth-protected-resource",
        "GET /.well-known/oauth-protected-resource/mcp",
        "GET /healthz",
        "GET /privacy",
        "POST /mcp",
        "POST /oauth/register",
        "POST /oauth/revoke",
        "POST /oauth/token",
        "POST /webhooks/google",
        "POST /webhooks/microsoft",
      ].sort(),
    );
    const selfChecked = before.filter((route) => ROUTE_NEEDS[route] !== "public");
    expect(selfChecked.sort()).toEqual(
      [
        "GET /api/v1/accounts",
        "GET /api/v1/calendars",
        "GET /api/v1/events",
        "GET /api/v1/free-time",
        "GET /api/v1/freebusy",
        "GET /api/v1/rules",
        "GET /api/v1/status",
        "POST /api/v1/rules/:ruleId/pause",
        "POST /api/v1/rules/:ruleId/resume",
        "POST /api/v1/sync",
        "POST /api/v1/events",
        "PATCH /api/v1/events/:eventId",
        "DELETE /api/v1/events/:eventId",
        "POST /mcp",
        "POST /oauth/token",
      ].sort(),
    );
  });

  it("names only actions of the catalog", () => {
    const unknown = Object.values(ROUTE_NEEDS).filter(
      (need) => need !== "public" && !(ACTIONS as readonly string[]).includes(need),
    );
    expect(unknown).toEqual([]);
  });

  it("keeps the admin and dev routes away from 'public'", () => {
    const open = Object.entries(ROUTE_NEEDS)
      .filter(([route]) => /^\w+ \/(admin|dev|tokens|accounts|rules)\b/.test(route))
      .filter(([, need]) => need === "public")
      .map(([route]) => route);
    expect(open).toEqual([]);
  });
});
