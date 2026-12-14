import { Hono, type Context } from "hono";
import type { AppEnv } from "../app-env";
import { mcpEnabled, permissionOffered, setupStatus } from "../config";
import type { Messages } from "../i18n";
import { can } from "../permissions";
import { log } from "../telemetry";
import { authenticate } from "./authenticate";
import { callErrorText, ERROR_STATUS, type CallError, type ErrorCode } from "./errors";
import { invokeOperation } from "./invoke";
import { apiMessages } from "./language";
import openApiDocument from "./openapi.json";
import { OPERATIONS, type InputSchema } from "./operations";

/**
 * The read-only REST API below `/api/v1`: one GET route per operation of the catalog, and the
 * OpenAPI document. Each route is a thin wrapper: the same operation, permission, limits and
 * answer as the MCP tool of the same name. The query parameters are the tool's arguments.
 *
 * The router is mounted before the language and session middleware and never reads a cookie. The
 * user comes only from the bearer token. Changes in `v1` are additive, as for the migrations.
 */

export const REST_BASE = "/api/v1";

const OPENAPI_PATH = "/openapi.json";
const DAY_MS = 86_400_000;

/** The HTTP reason phrase of each code: the `title` of a problem with type `about:blank`. */
const TITLES: Readonly<Record<ErrorCode, string>> = {
  invalid_arguments: "Bad Request",
  unauthorized: "Unauthorized",
  forbidden: "Forbidden",
  not_found: "Not Found",
  method_not_allowed: "Method Not Allowed",
  limit: "Too Many Requests",
  failed: "Internal Server Error",
  not_ready: "Service Unavailable",
};

/** An RFC 9457 problem. `code` is the code of the error catalog, `detail` its text. */
function problem(
  c: Context<AppEnv>,
  code: ErrorCode,
  detail: string,
  headers: Record<string, string> = {},
): Response {
  const status = ERROR_STATUS[code];
  return c.body(
    JSON.stringify({ type: "about:blank", title: TITLES[code], status, code, detail }),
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
  if (error.code !== "limit") return problem(c, error.code, detail);
  // A call that crossed midnight may go again at once; every other limit lasts the day.
  const wait = error.limit === "day" ? 1 : secondsToMidnight(Date.now());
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

// The same document for every deployment and user, so it needs no credential.
restApi.get(OPENAPI_PATH, (c) => c.json(openApiDocument));

for (const operation of OPERATIONS) {
  restApi.get(operation.path, async (c) => {
    const t = apiMessages(c.req.raw);
    if (!setupStatus(c.env).ready) return problem(c, "not_ready", t.mcp.errors.notReady);
    const authenticated = await authenticate(c.req.raw, c.env);
    if (!authenticated) {
      // RFC 6750: a request without credentials gets no error code, a refused token gets one.
      const challenge = c.req.header("authorization") ? 'Bearer error="invalid_token"' : "Bearer";
      return problem(c, "unauthorized", t.mcp.errors.unauthorized, {
        "WWW-Authenticate": challenge,
      });
    }
    const { user, credential } = authenticated;
    // The token stays, as at `/mcp`; the org's setting may come back.
    if (!can(user, "mcp:read")) return problem(c, "forbidden", t.mcp.errors.membersOff);
    // Without the flag the resource does not exist on this deployment, for any credential.
    if (!permissionOffered(c.env, operation.permission)) {
      return problem(c, "not_found", t.api.errors.notFound);
    }
    if (!can(user, operation.permission, credential)) {
      return problem(c, "forbidden", t.api.errors.forbidden);
    }
    const args = argumentsOf(new URL(c.req.url), operation.inputSchema);
    const outcome = await invokeOperation(c.env, user, operation, args);
    return "error" in outcome ? callProblem(c, t, outcome.error) : c.json(outcome.data);
  });
}

const PATHS = new Set([OPENAPI_PATH, ...OPERATIONS.map((operation) => operation.path)]);

// Paths below /api/v1 end here, so that no request with a bearer token reaches the session
// middleware. Every resource is read-only.
restApi.all("*", (c) => {
  const t = apiMessages(c.req.raw);
  const path = c.req.path.slice(REST_BASE.length);
  if (!PATHS.has(path)) return problem(c, "not_found", t.api.errors.notFound);
  return problem(c, "method_not_allowed", t.api.errors.methodNotAllowed, { Allow: "GET, HEAD" });
});
