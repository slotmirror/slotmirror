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

const admin = { id: "u", orgId: "default", role: "admin" as const, mcpForMembers: "all" as const };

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
