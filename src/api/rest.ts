import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppEnv } from "../app-env";
import {
  mcpEnabled,
  mcpEventsWriteEnabled,
  mcpSyncWriteEnabled,
  permissionOffered,
  setupStatus,
} from "../config";
import type { Messages } from "../i18n";
import { can } from "../permissions";
import { log } from "../telemetry";
import type { CurrentUser } from "../users";
import { authenticate } from "./authenticate";
import { callErrorText, ERROR_STATUS, type CallError, type ErrorCode } from "./errors";
import { invokeOperation } from "./invoke";
import { apiMessages } from "./language";
import allWritesOpenApiDocument from "./openapi-all-writes.json";
import eventsWriteOpenApiDocument from "./openapi-events-write.json";
import openApiDocument from "./openapi.json";
import syncWriteOpenApiDocument from "./openapi-sync-write.json";
import { OPERATIONS, type InputSchema, type Operation } from "./operations";

/**
 * The REST API below `/api/v1`: one route per operation of the catalog, and the OpenAPI document.
 * Each route is a thin wrapper: the same operation, permission, limits and answer as the MCP tool
 * of the same name. A read is a GET whose query parameters are the tool's arguments. A write takes
 * the method of its `WriteEffect`, only with its flag (MCP_SYNC_WRITE_ENABLED=1 or
 * MCP_EVENTS_WRITE_ENABLED=1): its path parameters and a JSON body are the arguments.
 *
 * The router is mounted before the language and session middleware and never reads a cookie. The
 * user comes only from the bearer token. Changes in `v1` are additive, as for the migrations.
 */

export const REST_BASE = "/api/v1";

const OPENAPI_PATH = "/openapi.json";
const DAY_MS = 86_400_000;
/**
 * The body of a write. The largest event write, with every character of its texts sent as a JSON
 * `\u` escape, is about 15 KB.
 */
const MAX_WRITE_BODY_BYTES = 32 * 1024;

/** The HTTP reason phrase of each code: the `title` of a problem with type `about:blank`. */
const TITLES: Readonly<Record<ErrorCode, string>> = {
  invalid_arguments: "Bad Request",
  unauthorized: "Unauthorized",
  forbidden: "Forbidden",
  not_found: "Not Found",
  method_not_allowed: "Method Not Allowed",
  conflict: "Conflict",
  limit: "Too Many Requests",
  failed: "Internal Server Error",
  not_ready: "Service Unavailable",
};

/**
 * An RFC 9457 problem. `code` is the code of the error catalog, `detail` its text. `extra` holds
 * extension members, such as the `reason` of a conflict.
 */
function problem(
  c: Context<AppEnv>,
  code: ErrorCode,
  detail: string,
  headers: Record<string, string> = {},
  extra: Record<string, string> = {},
): Response {
  const status = ERROR_STATUS[code];
  return c.body(
    JSON.stringify({ type: "about:blank", title: TITLES[code], status, code, detail, ...extra }),
    {
      status,
      headers: {
        "Content-Type": "application/problem+json",
        "Cache-Control": "no-store",
        ...headers,
      },
    },
  );
}

/** Seconds until the daily limits reset at 00:00 UTC. */
function secondsToMidnight(now: number): number {
  return Math.ceil((DAY_MS - (now % DAY_MS)) / 1000);
}

function callProblem(c: Context<AppEnv>, t: Messages, error: CallError): Response {
  if (error.code === "invalid_arguments" && error.problem === "noArguments") {
    return problem(c, error.code, t.api.errors.noParameters);
  }
  const detail = callErrorText(t.mcp.errors, error);
  if (error.code === "conflict")
    return problem(c, error.code, detail, {}, { reason: error.reason });
  if (error.code !== "limit") return problem(c, error.code, detail);
  // A call that crossed midnight may go again at once; a sync request waits for its minute, a
  // provider for the seconds it named; every other limit lasts the day.
  const wait =
    error.limit === "sync" || error.limit === "provider"
      ? error.retryAfterSeconds
      : error.limit === "day"
        ? 1
        : secondsToMidnight(Date.now());
  return problem(c, error.code, detail, { "Retry-After": String(wait) });
}

/**
 * The arguments of an operation from the query string. A parameter of type array takes every
 * value; a boolean takes "true" or "false"; an integer takes decimal digits. Anything else stays as
 * it came, so that the operation's own check refuses it: an unknown name, a repeated single value,
 * "yes", or "30.5".
 */
export function argumentsOf(url: URL, schema: InputSchema): Record<string, unknown> {
  // Object.fromEntries defines own properties, so a name such as "__proto__" stays a key that
  // the check refuses, instead of an assignment that sets the prototype.
  return Object.fromEntries(
    [...new Set(url.searchParams.keys())].map((name) => {
      const values = url.searchParams.getAll(name);
      const type = Object.hasOwn(schema.properties, name)
        ? schema.properties[name]?.type
        : undefined;
      const [value] = values;
      if (type === "array" || values.length !== 1) return [name, values];
      if (type === "boolean" && (value === "true" || value === "false")) {
        return [name, value === "true"];
      }
      if (type === "integer" && value !== undefined && /^-?\d{1,9}$/.test(value)) {
        return [name, Number(value)];
      }
      return [name, value];
    }),
  );
}

export const restApi = new Hono<AppEnv>();

// A failure of D1 or of the code reaches the client as a problem, never as the app's HTML page.
restApi.onError((error, c) => {
  log.error("api.request_failed", {}, error);
  return problem(c, "failed", apiMessages(c.req.raw).mcp.errors.internal);
});

restApi.use("*", async (c, next) => {
  if (!mcpEnabled(c.env))
    return problem(c, "not_found", apiMessages(c.req.raw).api.errors.notFound);
  c.header("Cache-Control", "no-store");
  await next();
});

// The same document for every deployment and user, so it needs no credential. It lists the writes
// only where the deployment offers them.
restApi.get(OPENAPI_PATH, (c) => {
  const sync = mcpSyncWriteEnabled(c.env);
  const events = mcpEventsWriteEnabled(c.env);
  return c.json(
    sync && events
      ? allWritesOpenApiDocument
      : events
        ? eventsWriteOpenApiDocument
        : sync
          ? syncWriteOpenApiDocument
          : openApiDocument,
  );
});

/** The Hono pattern of a catalog path: `{name}` becomes `:name`. */
function routeOf(path: Operation["path"]): string {
  return path.replace(/\{(\w+)\}/g, ":$1");
}

/**
 * The user and credential of a request that may call the operation, or the problem that refuses
 * it. Reads keep the order of checks they had before writes existed, so their answers stay the
 * same.
 */
async function admit(
  c: Context<AppEnv>,
  t: Messages,
  operation: Operation,
): Promise<{ user: CurrentUser } | { refused: Response }> {
  if (!setupStatus(c.env).ready) {
    return { refused: problem(c, "not_ready", t.mcp.errors.notReady) };
  }
  const authenticated = await authenticate(c.req.raw, c.env);
  if (!authenticated) {
    // RFC 6750: a request without credentials gets no error code, a refused token gets one.
    const challenge = c.req.header("authorization") ? 'Bearer error="invalid_token"' : "Bearer";
    return {
      refused: problem(c, "unauthorized", t.mcp.errors.unauthorized, {
        "WWW-Authenticate": challenge,
      }),
    };
  }
  const { user, credential } = authenticated;
  // The token stays, as at `/mcp`; the org's setting may come back.
  if (!can(user, "mcp:read")) return { refused: problem(c, "forbidden", t.mcp.errors.membersOff) };
  // Without the flag the resource does not exist on this deployment, for any credential.
  if (!permissionOffered(c.env, operation.permission)) {
    return { refused: problem(c, "not_found", t.api.errors.notFound) };
  }
  const forbidden = operation.write ? t.api.errors.forbiddenWrite : t.api.errors.forbidden;
  // The web pages guard the same change with this permission of the role.
  if (operation.roleAlsoNeeds && !can(user, operation.roleAlsoNeeds)) {
    return { refused: problem(c, "forbidden", forbidden) };
  }
  if (!can(user, operation.permission, credential)) {
    return { refused: problem(c, "forbidden", forbidden) };
  }
  return { user };
}

for (const operation of OPERATIONS.filter((candidate) => !candidate.write)) {
  restApi.get(operation.path, async (c) => {
    const t = apiMessages(c.req.raw);
    const admitted = await admit(c, t, operation);
    if ("refused" in admitted) return admitted.refused;
    const args = argumentsOf(new URL(c.req.url), operation.inputSchema);
    const outcome = await invokeOperation(c.env, admitted.user, operation, args);
    return "error" in outcome ? callProblem(c, t, outcome.error) : c.json(outcome.data);
  });
}

/**
 * The arguments of a write: its JSON body, which may be empty, and its path parameters. A body that
 * is no JSON object, or that names a path parameter again, is refused.
 */
function writeArguments(
  text: string,
  params: Record<string, string>,
): Record<string, unknown> | null {
  let body: unknown = {};
  if (text.trim() !== "") {
    try {
      body = JSON.parse(text);
    } catch {
      return null;
    }
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  if (Object.keys(params).some((name) => Object.hasOwn(body, name))) return null;
  return { ...body, ...params };
}

/**
 * A write exists only with its flag: without it, the request gets the answer of a method that the
 * path does not take, as if the route were not there.
 */
function offered(operation: Operation): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!permissionOffered(c.env, operation.permission)) return unmatched(c);
    await next();
  };
}

for (const operation of OPERATIONS.filter((candidate) => candidate.write)) {
  restApi.on(
    operation.write?.method ?? "POST",
    routeOf(operation.path),
    offered(operation),
    bodyLimit({
      maxSize: MAX_WRITE_BODY_BYTES,
      onError: (c) => problem(c, "invalid_arguments", apiMessages(c.req.raw).api.errors.body),
    }),
    async (c) => {
      const t = apiMessages(c.req.raw);
      const admitted = await admit(c, t, operation);
      if ("refused" in admitted) return admitted.refused;
      const args = writeArguments(await c.req.text(), c.req.param());
      if (!args) return problem(c, "invalid_arguments", t.api.errors.body);
      const outcome = await invokeOperation(c.env, admitted.user, operation, args);
      return "error" in outcome ? callProblem(c, t, outcome.error) : c.json(outcome.data);
    },
  );
}

/** The pattern of a catalog path, for the methods that a path allows. `{name}` is one segment. */
function pathPattern(path: string): RegExp {
  const escaped = path.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped.replace(/\{\w+\}/g, "[^/]+")}$`);
}

const READ_PATHS = new Set([
  OPENAPI_PATH,
  ...OPERATIONS.filter((operation) => !operation.write).map((operation) => operation.path),
]);
const WRITES = OPERATIONS.filter((operation) => operation.write).map((operation) => ({
  operation,
  method: operation.write?.method ?? "POST",
  pattern: pathPattern(operation.path),
}));

/**
 * The answer to a request that no route took: 405 with the methods that the path takes on this
 * deployment, or 404 if it takes none. A read answers GET and HEAD; a write, where the deployment
 * offers it, its own method.
 */
function unmatched(c: Context<AppEnv>): Response {
  const t = apiMessages(c.req.raw);
  const path = c.req.path.slice(REST_BASE.length);
  const reads = READ_PATHS.has(path) ? ["GET", "HEAD"] : [];
  const writes = WRITES.filter(
    ({ operation, pattern }) =>
      pattern.test(path) && permissionOffered(c.env, operation.permission),
  ).map(({ method }) => method);
  const allowed = [...reads, ...writes];
  if (allowed.length === 0) return problem(c, "not_found", t.api.errors.notFound);
  const detail =
    writes.length === 0
      ? t.api.errors.methodNotAllowed
      : reads.length === 0 && writes.length === 1 && writes[0] === "POST"
        ? t.api.errors.postOnly
        : t.api.errors.methodsAllowed(allowed.join(", "));
  return problem(c, "method_not_allowed", detail, { Allow: allowed.join(", ") });
}

// Paths below /api/v1 end here, so that no request with a bearer token reaches the session
// middleware.
restApi.all("*", unmatched);
