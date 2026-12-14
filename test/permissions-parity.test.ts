import { describe, expect, it } from "vitest";
import type { Credential } from "../src/api/authenticate";
import { OPERATIONS } from "../src/api/operations";
import {
  ACTIONS,
  can,
  type Action,
  type McpForMembers,
  type PermissionUser,
} from "../src/permissions";
import * as oracle from "./permissions-oracle";

/**
 * The permitkit adapter against the hand-written checks it replaces, over every role, org MCP
 * setting, action, credential kind and stored scope. The old effective right of a bearer request
 * is `can(user, action) && credentialActions(scope).has(action)`; of a session, `can` alone.
 */

const ROLES = ["admin", "member"] as const;
const MEMBERS: readonly McpForMembers[] = ["off", "all"];
const KINDS: readonly (Credential["kind"] | "session")[] = ["session", "api_token", "oauth_grant"];
/** Stored scopes: the four that the code writes, and others that only a bad row could hold. */
const SCOPES = [
  "read",
  "read events",
  "mcp:read",
  "mcp:read mcp:events",
  "",
  "events",
  "mcp:events",
  "read mcp:events",
  "mcp:read events",
  "write",
  "mcp:write",
  "READ",
];
/**
 * Actions that came after the oracle. The oracle does not know them, so the parity matrix leaves
 * them out; `test/permissions.test.ts` pins their grants.
 */
const AFTER_ORACLE: readonly Action[] = ["freebusy:read", "sync:write", "events:write"];
const ORACLE_ACTIONS = ACTIONS.filter((action) => !AFTER_ORACLE.includes(action));
const ORACLE_OPERATIONS = OPERATIONS.filter((op) => !AFTER_ORACLE.includes(op.permission));
const NOW = Date.parse("2026-11-27T12:00:00.000Z");
const LATER = "2026-12-27T12:00:00.000Z";

function oldRight(
  user: PermissionUser,
  action: Action,
  credential: { scope: string } | null,
): boolean {
  const role = oracle.can(user, action);
  return credential ? role && oracle.credentialActions(credential.scope).has(action) : role;
}

function credentialOf(kind: Credential["kind"], scope: string, expiresAt = LATER): Credential {
  return {
    kind,
    id: kind === "api_token" ? "6f1c2a4e-0000-4000-8000-000000000001" : "grant-1",
    scopes: scope.split(" ").filter((word) => word.length > 0),
    expiresAt,
  };
}

interface Case {
  key: string;
  user: PermissionUser;
  action: Action;
  kind: (typeof KINDS)[number];
  scope: string;
}

function cases(): Case[] {
  const all: Case[] = [];
  for (const role of ROLES) {
    for (const mcpForMembers of MEMBERS) {
      const user: PermissionUser = { id: `user-${role}`, orgId: "default", role, mcpForMembers };
      for (const action of ORACLE_ACTIONS) {
        for (const kind of KINDS) {
          for (const scope of kind === "session" ? [""] : SCOPES) {
            all.push({
              key: [role, mcpForMembers, action, kind, scope].join("|"),
              user,
              action,
              kind,
              scope,
            });
          }
        }
      }
    }
  }
  return all;
}

describe("permitkit adapter parity", () => {
  it("decides every role, org setting, action, credential kind and scope as before", () => {
    const differ: string[] = [];
    let allowed = 0;
    const all = cases();
    for (const item of all) {
      const credential = item.kind === "session" ? null : credentialOf(item.kind, item.scope);
      const before = oldRight(item.user, item.action, credential ? { scope: item.scope } : null);
      const after = can(item.user, item.action, credential, NOW);
      if (before !== after) differ.push(`${item.key}: old ${before}, new ${after}`);
      if (after) allowed += 1;
    }
    expect(differ).toEqual([]);
    // Control: the matrix holds both answers, so a check that always allows or denies fails.
    expect(all.length).toBe(2 * 2 * ORACLE_ACTIONS.length * (1 + 2 * SCOPES.length));
    expect(ORACLE_ACTIONS.length).toBe(ACTIONS.length - AFTER_ORACLE.length);
    expect(allowed).toBeGreaterThan(0);
    expect(allowed).toBeLessThan(all.length);
  });

  it("lists the same tools for every role, org setting and credential", () => {
    for (const role of ROLES) {
      for (const mcpForMembers of MEMBERS) {
        const user: PermissionUser = { id: "u", orgId: "default", role, mcpForMembers };
        for (const kind of ["api_token", "oauth_grant"] as const) {
          for (const scope of SCOPES) {
            const granted = oracle.credentialActions(scope);
            const before = oracle
              .permitted(
                user,
                ORACLE_OPERATIONS.map((op) => ({ ...op, action: op.permission })),
              )
              .filter((op) => granted.has(op.action))
              .map((op) => op.name);
            const credential = credentialOf(kind, scope);
            const after = ORACLE_OPERATIONS.filter((op) =>
              can(user, op.permission, credential, NOW),
            ).map((op) => op.name);
            expect(after, `${role} ${mcpForMembers} ${kind} "${scope}"`).toEqual(before);
          }
        }
      }
    }
  });

  it("refuses a credential at and after its expiry, which the old check left to authentication", () => {
    const user: PermissionUser = { id: "u", orgId: "default", role: "admin", mcpForMembers: "all" };
    const expired = credentialOf("api_token", "read events", new Date(NOW).toISOString());
    expect(can(user, "mcp:read", expired, NOW)).toBe(false);
    expect(can(user, "mcp:read", expired, NOW - 1)).toBe(true);
  });
});
