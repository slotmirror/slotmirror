import {
  compilePolicy,
  decide,
  defineCatalog,
  type AccessRequest,
  type Actor,
  type CatalogDefinition,
  type CompiledPolicy,
  type RoleAssignment,
  type Scope,
} from "permitkit";
import * as z from "zod/mini";
import type { Role } from "./access";
import type { Credential } from "./api/authenticate";
import { log } from "./telemetry";

/**
 * Every action that a route or an MCP tool can ask for, as `resource:verb`. Each is a permitkit
 * permission of the same name. Data still belongs to one user each; the SQL of each route filters
 * by `user_id`, and this catalog does not replace that.
 */
export const ACTIONS = [
  "accounts:read",
  "accounts:write",
  "rules:read",
  "rules:write",
  "activity:read",
  "account:delete",
  "tokens:read",
  "tokens:create",
  "tokens:revoke",
  "apps:connect",
  "mcp:read",
  "mcp:write",
  "events:read",
  "freebusy:read",
  "sync:write",
  "events:write",
  "users:read",
  "users:manage",
  "org:audit",
  "org:operate",
  "org:policy",
  "dev:tools",
] as const;

export type Action = (typeof ACTIONS)[number];

/** Whether members, not only admins, may use MCP. Stored in `orgs.mcp_for_members`. */
export const mcpForMembersSchema = z.enum(["off", "all"]);
export type McpForMembers = z.infer<typeof mcpForMembersSchema>;

/** A value from the database. Anything unknown counts as "off", so that a bad row opens nothing. */
export function parseMcpForMembers(raw: unknown): McpForMembers {
  const parsed = mcpForMembersSchema.safeParse(raw);
  return parsed.success ? parsed.data : "off";
}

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
 * the user allowed to read events, and MCP_EVENTS_ENABLED=1. `freebusy:read` needs a credential
 * that the user allowed to read free/busy times or events, and MCP_FREEBUSY_ENABLED=1. `sync:write`
 * needs a credential that the user allowed to control the sync, and MCP_SYNC_WRITE_ENABLED=1.
 * `events:write` needs a credential that the user allowed to write events, and
 * MCP_EVENTS_WRITE_ENABLED=1; each write also needs a calendar that its owner opened for writes.
 */
const MEMBER_MCP: readonly Action[] = [
  "tokens:create",
  "apps:connect",
  "mcp:read",
  "events:read",
  "freebusy:read",
  "sync:write",
  "events:write",
];

const ADMIN_ONLY: readonly Action[] = [
  "users:read",
  "users:manage",
  "org:audit",
  "org:operate",
  "org:policy",
  "dev:tools",
];

/** Actions that exist only while the deployment has MCP_ENABLED=1. Their routes are 404 without. */
export const MCP_ACTIONS: ReadonlySet<Action> = new Set<Action>([...MEMBER_MCP, "mcp:write"]);

/** OAuth scope of the MCP tools that read sync state. Every credential has it. */
export const READ_SCOPE = "mcp:read";
/** OAuth scope of the tool that reads calendar events. Only a credential the user allowed has it. */
export const EVENTS_SCOPE = "mcp:events";
/**
 * OAuth scope of the tools that read busy and free times, without any content. Only a credential
 * the user allowed has it; one with `mcp:events` reads free/busy as well.
 */
export const FREEBUSY_SCOPE = "mcp:freebusy";
/**
 * OAuth scope of the tools that start syncs and pause or resume rules. Only a credential the user
 * allowed has it. No read scope implies it, and it implies no other permission.
 */
export const SYNC_SCOPE = "mcp:sync";
/**
 * OAuth scope of the tools that create, change and delete events. Only a credential the user
 * allowed has it. No other scope implies it, and it implies no other permission: reading events
 * needs `mcp:events` as well.
 */
export const EVENTS_WRITE_SCOPE = "mcp:events:write";
/** The word of a personal token's stored scope for event writes. */
export const EVENTS_WRITE_WORD = "events:write";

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

const POLICY_DOCUMENT = {
  schema: 2,
  version: "slotmirror-roles-1",
  roles: {
    admin: {
      grants: [grant("admin", [...SELF_SERVICE, ...MEMBER_MCP, ...ADMIN_ONLY])],
    },
    member: { grants: [grant("self-service", SELF_SERVICE)] },
    // `mcp:write` belongs to nobody: each write has an action of its own, such as `sync:write`.
    "mcp-member": { grants: [grant("member-mcp", MEMBER_MCP)] },
  },
  denies: [],
  approvalRules: [],
  separationOfDuties: {
    requesterNeverApprovesSameType: false,
    exclusiveRequestAndApproveRoles: false,
  },
};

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
 *
 * Built once per isolate: `can` runs several times per request. If building fails, every check
 * denies and the failure is logged once. The module must still load: sync and webhooks import it
 * through `src/users.ts`.
 */
const POLICY: CompiledPolicy | null = compiledPolicy();

function compiledPolicy(): CompiledPolicy | null {
  try {
    return compilePolicy(defineCatalog(catalogDefinition()), POLICY_DOCUMENT);
  } catch (error) {
    log.error("permissions.policy_failed", {}, error);
    return null;
  }
}

/**
 * The permissions that a credential carries, from its stored scope. A personal token stores
 * `read`, plus `freebusy`, `events`, `sync` and `events:write` if its user allowed them; an OAuth
 * grant `mcp:read`, plus `mcp:freebusy`, `mcp:events`, `mcp:sync` and `mcp:events:write`. Tokens
 * and grants from before these choices store only the read scope, so they never gain
 * `freebusy:read`, `events:read`, `sync:write` or `events:write`. Event access includes free/busy:
 * an event shows its times anyway. A read never grants a write, and one write never grants another.
 */
export function scopePermissions(scopes: readonly string[]): Action[] {
  const permissions: Action[] = [];
  if (scopes.includes("read") || scopes.includes(READ_SCOPE)) permissions.push("mcp:read");
  const events = scopes.includes("events") || scopes.includes(EVENTS_SCOPE);
  if (events) permissions.push("events:read");
  if (events || scopes.includes("freebusy") || scopes.includes(FREEBUSY_SCOPE)) {
    permissions.push("freebusy:read");
  }
  if (scopes.includes("sync") || scopes.includes(SYNC_SCOPE)) permissions.push("sync:write");
  if (scopes.includes(EVENTS_WRITE_WORD) || scopes.includes(EVENTS_WRITE_SCOPE)) {
    permissions.push("events:write");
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
 * The permitkit request for a user's action, or null if the credential carries no permission.
 * permitkit refuses a grant without permissions; such a credential carries nothing.
 */
function requestOf(
  user: PermissionUser,
  action: Action,
  credential: Credential | null,
  now: number,
): AccessRequest | null {
  let act: Actor | null = null;
  if (credential) {
    const permissions = scopePermissions(credential.scopes);
    if (permissions.length === 0) return null;
    act = agentOf(user, credential, permissions);
  }
  const [resource = "", verb = ""] = action.split(":");
  return {
    subject: { type: "human", id: user.id, roles: rolesOf(user), act },
    action: { name: verb },
    resource: { type: resource, properties: { [ORG]: user.orgId } },
    context: { now: new Date(now).toISOString() },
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
  const request = requestOf(user, action, credential, now);
  if (request === null || POLICY === null) return false;
  const decision = decide(POLICY, request);
  // These deny without a rule: a value that permitkit refuses, or an action outside its catalog.
  // The log names only the reason, never the user, the credential or the request.
  if (decision.reason === "invalid_request" || decision.reason === "unknown_permission") {
    log.error("permissions.decision_refused", { reason: decision.reason });
  }
  return decision.allowed;
}

const WARM_UP_NOW = Date.parse("2026-01-01T00:00:00.000Z");
const WARM_UP_ADMIN: PermissionUser = {
  id: "warm-up-admin",
  orgId: "warm-up",
  role: "admin",
  mcpForMembers: "off",
};
const WARM_UP_MEMBER: PermissionUser = {
  id: "warm-up-member",
  orgId: "warm-up",
  role: "member",
  mcpForMembers: "all",
};
const WARM_UP_REQUESTS: readonly (readonly [PermissionUser, Action, Credential | null])[] = [
  [WARM_UP_ADMIN, "users:read", null],
  [WARM_UP_MEMBER, "rules:read", null],
  [
    WARM_UP_MEMBER,
    "mcp:read",
    {
      kind: "api_token",
      id: "warm-up-token",
      scopes: [READ_SCOPE],
      expiresAt: "2026-01-01T01:00:00.000Z",
    },
  ],
];

/**
 * Decides one allowed request for an admin, a member and a bearer credential while the isolate
 * loads. The first decisions of an isolate cost several ms of CPU more than later ones, because V8
 * compiles permitkit's code on first use, and the Free plan allows 10 ms of CPU per request. The
 * warm-up runs in every isolate that loads this module, including AccountSync Durable Objects and
 * cron, at a few ms of startup. The decisions are discarded and log nothing, so no later decision
 * changes.
 */
function warmUp(policy: CompiledPolicy): void {
  for (const [user, action, credential] of WARM_UP_REQUESTS) {
    const request = requestOf(user, action, credential, WARM_UP_NOW);
    if (request !== null) decide(policy, request);
  }
}

if (POLICY !== null) {
  try {
    warmUp(POLICY);
  } catch {
    // The first real decision reports the failure.
  }
}
