import type { Context, MiddlewareHandler } from "hono";
import { matchedRoutes, routePath } from "hono/route";
import type { AppEnv } from "./app-env";
import { mcpEnabled } from "./config";
import type { Messages } from "./i18n";
import { can, MCP_ACTIONS, type Action } from "./permissions";
import type { CurrentUser } from "./users";

/**
 * What a route needs:
 * - an action: a signed-in user must have it, see `can`;
 * - "public": no action. Such a route has no user, or checks its own credential (a webhook, an
 *   OAuth request, the sign-in), or only ends a session.
 */
export type RouteNeed = Action | "public";

/**
 * Every route of the app, as "METHOD path" with Hono's path pattern. A route that is missing here
 * answers 404 to everyone; a test fails for it. `/mcp`, `/api/v1` and `/oauth/token` run before the
 * session, so this table only names their action: `src/mcp.ts`, `src/api/rest.ts` and
 * `src/mcp-oauth.ts` check it.
 */
export const ROUTE_NEEDS: Readonly<Record<string, RouteNeed>> = {
  "GET /healthz": "public",
  "POST /webhooks/microsoft": "public",
  "POST /webhooks/google": "public",
  "POST /mcp": "mcp:read",
  "GET /api/v1/openapi.json": "public",
  "GET /api/v1/accounts": "mcp:read",
  "GET /api/v1/calendars": "mcp:read",
  "GET /api/v1/rules": "mcp:read",
  "GET /api/v1/status": "mcp:read",
  "GET /api/v1/events": "events:read",
  "GET /api/v1/freebusy": "freebusy:read",
  "GET /api/v1/free-time": "freebusy:read",
  // The writes exist only with MCP_SYNC_WRITE_ENABLED=1. Pause and resume also need `rules:write`
  // of the role, as the web routes do; `src/api/rest.ts` checks both.
  "POST /api/v1/sync": "sync:write",
  "POST /api/v1/rules/:ruleId/pause": "sync:write",
  "POST /api/v1/rules/:ruleId/resume": "sync:write",
  // The event writes exist only with MCP_EVENTS_WRITE_ENABLED=1, and each needs a calendar that its
  // owner opened for writes; `src/event-writes.ts` checks it.
  "POST /api/v1/events": "events:write",
  "PATCH /api/v1/events/:eventId": "events:write",
  "DELETE /api/v1/events/:eventId": "events:write",
  "GET /.well-known/oauth-protected-resource": "public",
  "GET /.well-known/oauth-protected-resource/mcp": "public",
  "GET /.well-known/oauth-authorization-server": "public",
  "POST /oauth/register": "public",
  "POST /oauth/token": "apps:connect",
  "POST /oauth/revoke": "public",
  "GET /privacy": "public",
  "POST /auth/logout": "public",
  "GET /auth/:provider/login": "public",
  // The callback finishes a sign-in or a connect. A connect needs the signed state that
  // `/auth/:provider/connect` sets, and that route needs "accounts:write".
  "GET /auth/:provider/callback": "public",
  "GET /auth/:provider/connect": "accounts:write",
  "GET /": "accounts:read",
  "POST /accounts/:id/settings": "accounts:write",
  "POST /accounts/:id/name": "accounts:write",
  "GET /accounts/:id/disconnect": "accounts:write",
  "POST /accounts/:id/disconnect": "accounts:write",
  "POST /rules/calendars/refresh": "rules:write",
  "POST /rules": "rules:write",
  "POST /rules/group/all": "rules:write",
  "POST /rules/group/:accountId": "rules:write",
  "POST /rules/direction": "rules:write",
  "POST /rules/choices": "rules:write",
  "POST /rules/direction/details": "rules:write",
  "POST /rules/direction/color": "rules:write",
  "POST /rules/direction/hours": "rules:write",
  "POST /rules/direction/buffer": "rules:write",
  "POST /rules/source/buffer": "rules:write",
  "POST /rules/direction/reset": "rules:write",
  "POST /rules/source-calendar/:calendarId": "rules:write",
  "POST /rules/settings": "rules:write",
  // Dry runs: they read the calendars and write nothing.
  "POST /rules/direction/check": "rules:read",
  "POST /rules/:id/preview": "rules:read",
  "POST /rules/:id/run": "rules:write",
  "POST /rules/:id/enable": "rules:write",
  "POST /rules/:id/pause": "rules:write",
  "POST /rules/:id/delete": "rules:write",
  // The pages of the app. The Overview is `GET /`.
  "GET /mirroring": "rules:read",
  "POST /mirroring": "rules:write",
  "GET /calendars": "accounts:read",
  // The handler asks for "org:audit" for `?scope=org`.
  "GET /activity": "activity:read",
  "POST /calendars/refresh": "rules:write",
  "POST /calendars/:id": "accounts:write",
  // The page of the previous release, `/next/...`: a GET answers 308 to the page without the
  // prefix, and the POST endpoints keep working for one release (see `mountAppPages`). The GET
  // routes of the mounted routers never answer, because the redirects come first.
  "GET /next": "accounts:read",
  "GET /next/mirroring": "rules:read",
  "GET /next/calendars": "accounts:read",
  "GET /next/activity": "activity:read",
  "GET /next/tokens": "tokens:read",
  "GET /next/admin": "users:read",
  // The list of rules moved to Mirroring: a permanent redirect.
  "GET /rules": "rules:read",
  "POST /next/mirroring": "rules:write",
  "POST /next/calendars/refresh": "rules:write",
  "POST /next/calendars/:id": "accounts:write",
  "POST /next/tokens": "tokens:create",
  "POST /next/tokens/apps/:id/revoke": "tokens:revoke",
  "POST /next/tokens/:id/revoke": "tokens:revoke",
  "POST /next/admin/users/:id/delete": "users:manage",
  "POST /next/admin/users/:id/reset-sign-in": "users:manage",
  "POST /next/admin/users/:id/revoke-tokens": "users:manage",
  "POST /next/admin/compare": "org:operate",
  "POST /next/admin/test-alert": "org:operate",
  "POST /next/admin/mcp-policy": "org:policy",
  // An admin also sees the rest of other users there; the handler asks for "org:audit".
  "GET /cleanup": "activity:read",
  "GET /account/delete": "account:delete",
  "POST /account/delete": "account:delete",
  "GET /tokens": "tokens:read",
  "POST /tokens": "tokens:create",
  "POST /tokens/apps/:id/revoke": "tokens:revoke",
  "POST /tokens/:id/revoke": "tokens:revoke",
  "GET /oauth/authorize": "apps:connect",
  "POST /oauth/authorize": "apps:connect",
  "GET /admin": "users:read",
  "GET /admin/users/:id/delete": "users:manage",
  "POST /admin/users/:id/delete": "users:manage",
  "POST /admin/users/:id/reset-sign-in": "users:manage",
  "POST /admin/users/:id/revoke-tokens": "users:manage",
  "GET /admin/activity": "org:audit",
  "POST /admin/compare": "org:operate",
  "POST /admin/test-alert": "org:operate",
  "POST /admin/mcp-policy": "org:policy",
  "GET /dev/probe": "dev:tools",
  "GET /dev/rpc-budget": "dev:tools",
  "POST /dev/seed": "dev:tools",
  "POST /dev/burst": "dev:tools",
  "POST /dev/cycle": "dev:tools",
  "GET /dev/stats": "dev:tools",
  "GET /dev/next-preview/:page": "dev:tools",
};

/**
 * Routes that write something that another action guards, besides the action in `ROUTE_NEEDS`. A
 * user needs both. The calendar panel stores the account's name and hours (`accounts:write`) and
 * also adds, removes and changes rules (`rules:write`), as the old rule routes do.
 */
export const ROUTE_ALSO_NEEDS: Readonly<Record<string, Action>> = {
  "POST /calendars/:id": "rules:write",
  "POST /next/calendars/:id": "rules:write",
};

/** Refusals that get a page instead of a 404, because a person follows a link to them. */
const REFUSAL_PAGES: Readonly<Record<string, (t: Messages) => string>> = {
  "GET /admin": (t) => t.admin.onlyAdmins,
  "GET /oauth/authorize": (t) => t.consent.mcpOff,
  "POST /oauth/authorize": (t) => t.consent.mcpOff,
};

/** The first matched route that is not a middleware. */
function answering(c: Context<AppEnv>) {
  return matchedRoutes(c).find((candidate) => candidate.method !== "ALL");
}

/**
 * The route that answers a request: the first matched route that is not a middleware. Hono runs
 * the matched handlers in this order, and `use()` registers its middleware with method "ALL".
 */
export function answeringRoute(c: Context<AppEnv>): string | null {
  const route = answering(c);
  return route ? `${route.method} ${route.path}` : null;
}

/**
 * The pattern of the answering route, for the log of a failed request, never the path itself. The
 * last matched handler can be a middleware ("/rules/*" for `GET /rules`, whose redirect comes
 * before the router's guard), so it names the route only if nothing else matched.
 */
export function answeringPattern(c: Context<AppEnv>): string {
  return answering(c)?.path ?? routePath(c, -1);
}

/**
 * Check the action of the answering route before its handler runs. Without a user the handler
 * decides, as before: it sends the visitor to the sign-in. A request that matches no route in
 * `ROUTE_NEEDS` answers 404.
 */
export function routePermissions(
  refusalPage: (
    c: Context<AppEnv>,
    message: (t: Messages) => string,
  ) => Response | Promise<Response>,
  // The test of one action. A test replaces it to try a role that lacks one action of a pair.
  allows: (user: CurrentUser, action: Action) => boolean = can,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    // No named route answers: a 404 anyway, unless an `all()` handler would run without a check.
    const route = answeringRoute(c);
    if (route === null) return c.notFound();
    const need = ROUTE_NEEDS[route];
    if (need === undefined) return c.notFound();
    if (need === "public") return next();
    if (MCP_ACTIONS.has(need) && !mcpEnabled(c.env)) return c.notFound();
    const user = c.get("user");
    if (!user) return next();
    const also = ROUTE_ALSO_NEEDS[route];
    if (allows(user, need) && (also === undefined || allows(user, also))) return next();
    const page = REFUSAL_PAGES[route];
    return page ? refusalPage(c, page) : c.notFound();
  };
}
