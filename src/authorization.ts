import {
  compilePolicy,
  decide,
  defineCatalog,
  type AccessRequest,
  type Actor,
  type CatalogDefinition,
  type RoleAssignment,
  type Scope,
} from "permitkit";
import type { Credential } from "./api/authenticate";
import { ACTIONS, EVENTS_SCOPE, READ_SCOPE, type Action, type McpForMembers } from "./permissions";
import type { Role } from "./access";

/**
 * slotmirror's roles and credentials as a permitkit policy. permitkit decides; slotmirror keeps
 * which route needs which action, the MCP flags, the admission at sign-in, the `user_id` filter of
 * every query and the tool-call budgets.
 *
 * - Each action `<resource>:<verb>` is a permitkit permission of the same name.
 * - Roles: `admin`, `member`, and `mcp-member` for a member of an org that allows MCP to members.
 *   Each assignment applies to the user's org; each request names that org on its resource.
 * - A browser session acts directly (`act: null`). A bearer credential acts as an agent with a
 *   grant from its user: the effective right is role ∩ grant.
 * - No deny rules, no approval rules, separation of duties off. No decision record is stored.
 */

/** What a decision needs to know about a user. The values come with the user, without a query. */
export interface PermissionUser {
  id: string;
  orgId: string;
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
 * the user allowed to read events, and MCP_EVENTS_ENABLED=1.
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

/** The resource property that scopes every role assignment to one org. */
const ORG = "org";

function catalogDefinition(): CatalogDefinition {
  const verbs = new Map<string, string[]>();
  for (const action of ACTIONS) {
    const [resource = "", verb = ""] = action.split(":");
    verbs.set(resource, [...(verbs.get(resource) ?? []), verb]);
  }
  return Object.fromEntries(
    [...verbs].map(([resource, actions]) => [resource, { actions, scopes: [ORG] }]),
  );
}

const grant = (id: string, permissions: readonly Action[]) => ({
  id,
  permissions: [...permissions],
  scope: { kind: "all" } as const,
  limits: { kind: "unlimited" } as const,
});

// Built once per isolate: `can` runs several times per request.
const CATALOG = defineCatalog(catalogDefinition());
const POLICY = compilePolicy(CATALOG, {
  schema: 2,
  version: "slotmirror-roles-1",
  roles: {
    admin: { grants: [grant("admin", [...SELF_SERVICE, ...MEMBER_MCP, ...ADMIN_ONLY])] },
    member: { grants: [grant("self-service", SELF_SERVICE)] },
    // `mcp:write` belongs to nobody until a tool writes.
    "mcp-member": { grants: [grant("member-mcp", MEMBER_MCP)] },
  },
  denies: [],
  approvalRules: [],
  separationOfDuties: {
    requesterNeverApprovesSameType: false,
    exclusiveRequestAndApproveRoles: false,
  },
});

/**
 * The permissions that a credential carries, from its stored scope. A personal token stores
 * `read` or `read events`, an OAuth grant `mcp:read` or `mcp:read mcp:events`. Tokens and grants
 * from before event access store only the read scope, so they never gain `events:read`.
 */
export function scopePermissions(scopes: readonly string[]): Action[] {
  const permissions: Action[] = [];
  if (scopes.includes("read") || scopes.includes(READ_SCOPE)) permissions.push("mcp:read");
  if (scopes.includes("events") || scopes.includes(EVENTS_SCOPE)) {
    permissions.push("events:read");
  }
  return permissions;
}

function rolesOf(user: PermissionUser): RoleAssignment[] {
  const scope: Scope = { kind: "match", properties: { [ORG]: [user.orgId] } };
  if (user.role === "admin") return [{ role: "admin", scope }];
  return user.mcpForMembers === "all"
    ? [
        { role: "member", scope },
        { role: "mcp-member", scope },
      ]
    : [{ role: "member", scope }];
}

function agentOf(user: PermissionUser, credential: Credential, permissions: Action[]): Actor {
  return {
    type: "agent",
    id: credential.id,
    grant: {
      id: `${credential.kind}:${credential.id}`,
      principalId: user.id,
      principalType: "human",
      agentId: credential.id,
      entries: [{ permissions, scope: { kind: "all" }, limits: { kind: "unlimited" } }],
      notBefore: null,
      expiresAt: credential.expiresAt,
      revokedAt: null,
    },
    act: null,
  };
}

/**
 * Whether the user may do the action. Without a credential the user acts in a browser session,
 * and only the roles decide. With a bearer credential, the credential must carry the action too.
 */
export function can(
  user: PermissionUser,
  action: Action,
  credential: Credential | null = null,
  now = Date.now(),
): boolean {
  let act: Actor | null = null;
  if (credential) {
    const permissions = scopePermissions(credential.scopes);
    // permitkit refuses a grant without permissions; such a credential carries nothing.
    if (permissions.length === 0) return false;
    act = agentOf(user, credential, permissions);
  }
  const [resource = "", verb = ""] = action.split(":");
  const request: AccessRequest = {
    subject: { type: "human", id: user.id, roles: rolesOf(user), act },
    action: { name: verb },
    resource: { type: resource, properties: { [ORG]: user.orgId } },
    context: { now: new Date(now).toISOString() },
  };
  return decide(POLICY, request).allowed;
}
