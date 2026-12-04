import type { Action, McpForMembers } from "../src/permissions";
import type { Role } from "../src/access";

/**
 * The hand-written permission checks that permitkit replaced, frozen as they were at 32adbd6
 * (`src/permissions.ts`), as the oracle of `test/permissions-parity.test.ts`. Do not change them
 * to match a new policy: the parity test pins the old behavior.
 */

const READ_SCOPE = "mcp:read";
const EVENTS_SCOPE = "mcp:events";

/** What `can` needs to know about a user. The values come with the user, without another query. */
export interface Principal {
  role: Role;
  mcpForMembers: McpForMembers;
}

/** The actions of a user's own data, which every admitted user has. */
const SELF_SERVICE: readonly Action[] = [
  "accounts:read",
  "accounts:write",
  "rules:read",
  "rules:write",
  "activity:read",
  "account:delete",
  "tokens:read",
  // Revoking gives up access. A user keeps it after the org turns MCP off for members.
  "tokens:revoke",
];

/**
 * The actions that the org's MCP setting gives members. `events:read` also needs a credential that
 * the user allowed to read events, and MCP_EVENTS_ENABLED=1; see `credentialActions`.
 */
const MEMBER_MCP: readonly Action[] = ["tokens:create", "apps:connect", "mcp:read", "events:read"];

const ADMIN_ONLY: readonly Action[] = [
  "users:read",
  "users:manage",
  "org:audit",
  "org:operate",
  "org:policy",
  "dev:tools",
];

// The three possible sets, built once: `can` runs several times per request.
const ADMIN_GRANTS: ReadonlySet<Action> = new Set([...SELF_SERVICE, ...MEMBER_MCP, ...ADMIN_ONLY]);
const MEMBER_GRANTS: ReadonlySet<Action> = new Set([...SELF_SERVICE, ...MEMBER_MCP]);
const MEMBER_GRANTS_WITHOUT_MCP: ReadonlySet<Action> = new Set(SELF_SERVICE);

/**
 * The actions of a user from slotmirror's own roles and org settings. Another source, such as
 * roles from the identity provider, may only remove actions from this set, never add one.
 * `mcp:write` belongs to nobody until a tool writes.
 */
export function nativeGrants(principal: Principal): ReadonlySet<Action> {
  if (principal.role === "admin") return ADMIN_GRANTS;
  return principal.mcpForMembers === "all" ? MEMBER_GRANTS : MEMBER_GRANTS_WITHOUT_MCP;
}

export function can(principal: Principal, action: Action): boolean {
  return nativeGrants(principal).has(action);
}

/** The items whose action the principal has, such as the MCP tools a user may see and call. */
export function permitted<T extends { action: Action }>(
  principal: Principal,
  items: readonly T[],
): T[] {
  const grants = nativeGrants(principal);
  return items.filter((item) => grants.has(item.action));
}

/**
 * The MCP actions that a credential carries, from its stored scope. A personal token stores
 * `read` or `read events`, an OAuth grant `mcp:read` or `mcp:read mcp:events`. Tokens and grants
 * from before event access store only the read scope, so they never gain `events:read`. The role
 * still decides as well: an action counts only if `can` also grants it.
 */
export function credentialActions(scope: string): ReadonlySet<Action> {
  const words = new Set(scope.split(" "));
  const actions = new Set<Action>();
  if (words.has("read") || words.has(READ_SCOPE)) actions.add("mcp:read");
  if (words.has("events") || words.has(EVENTS_SCOPE)) actions.add("events:read");
  return actions;
}
