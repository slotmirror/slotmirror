import type { AccessRequest, CompiledPolicy } from "permitkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LogRecord } from "../src/telemetry";

afterEach(() => {
  vi.doUnmock("permitkit");
  vi.resetModules();
});

/** A fresh copy of the permission module, with its log records collected. */
async function loadPermissions() {
  vi.resetModules();
  // After the reset, the permission module imports this new copy of the telemetry module.
  const telemetry = await import("../src/telemetry");
  const records: LogRecord[] = [];
  telemetry.setTelemetry({
    ...telemetry.getTelemetry(),
    tracer: telemetry.noopTracer,
    sink: { write: (record) => records.push(record) },
  });
  const { can } = await import("../src/permissions");
  return { can, records };
}

const admin = {
  id: "u",
  orgId: "default",
  role: "admin" as const,
  mcpForMembers: "all" as const,
};

describe("a policy that does not compile", () => {
  it("still loads the module, denies every check and logs once", async () => {
    vi.doMock("permitkit", async (original) => ({
      ...(await original<typeof import("permitkit")>()),
      compilePolicy: () => {
        throw new Error("policy broken");
      },
    }));
    const { can, records } = await loadPermissions();
    expect(can(admin, "accounts:read")).toBe(false);
    expect(can(admin, "users:read")).toBe(false);
    expect(records.map((record) => record.event)).toEqual(["permissions.policy_failed"]);
  });

  it("allows as before when the policy compiles", async () => {
    const { can, records } = await loadPermissions();
    expect(can(admin, "accounts:read")).toBe(true);
    expect(records).toEqual([]);
  });
});

describe("loading the module", () => {
  it("decides one allowed request for an admin, a member and a bearer credential before any check, and logs nothing", async () => {
    const decisions: { actor: string; roles: string[]; allowed: boolean }[] = [];
    vi.doMock("permitkit", async (original) => {
      const permitkit = await original<typeof import("permitkit")>();
      return {
        ...permitkit,
        decide: (policy: CompiledPolicy, request: AccessRequest) => {
          const decision = permitkit.decide(policy, request);
          const { subject } = request;
          decisions.push({
            actor: subject.act === null ? "session" : subject.act.type,
            roles: subject.roles.map((assignment) => assignment.role),
            allowed: decision.allowed,
          });
          return decision;
        },
      };
    });
    const { records } = await loadPermissions();
    expect(decisions).toEqual([
      { actor: "session", roles: ["admin"], allowed: true },
      { actor: "session", roles: ["member", "mcp-member"], allowed: true },
      { actor: "agent", roles: ["member", "mcp-member"], allowed: true },
    ]);
    expect(records).toEqual([]);
  });

  it("still loads when a warm-up decision throws, and logs nothing", async () => {
    vi.doMock("permitkit", async (original) => {
      const permitkit = await original<typeof import("permitkit")>();
      return {
        ...permitkit,
        decide: (policy: CompiledPolicy, request: AccessRequest) => {
          if (request.subject.id.startsWith("warm-up")) throw new Error("warm-up broken");
          return permitkit.decide(policy, request);
        },
      };
    });
    const { can, records } = await loadPermissions();
    expect(can(admin, "accounts:read")).toBe(true);
    expect(records).toEqual([]);
  });
});
