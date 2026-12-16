import { messagesFor } from "../i18n";
import { ERROR_STATUS, type ConflictReason, type ErrorCode } from "./errors";
import type { Operation } from "./operations";

/**
 * The OpenAPI 3.1 document of the REST API, built from the operation catalog. `buildOpenApiDocument`
 * runs at build time only: `pnpm openapi:generate` writes two files from it, and a test fails if a
 * file and this function differ. The document is English, as the API reference on the website is.
 *
 * There is one document per set of writes that a deployment offers: the reads only, the sync
 * control (MCP_SYNC_WRITE_ENABLED=1), the event writes (MCP_EVENTS_WRITE_ENABLED=1), or both, each
 * with the texts that its writes need. `openapi.json` is the document of reads, for the CLI and for
 * links. The Worker ships only `openapi-all-writes.json` and derives the other three from it, in
 * `openapi-document.ts`, through the helpers that this file exports. A new write flag adds no file.
 */

const OPENAPI_VERSION = "3.1.1";

/** The path of the document itself, which every document lists last. */
export const OPENAPI_PATH = "/openapi.json";

/** What each code means for a client, as the docs page explains it. */
const ERROR_DESCRIPTIONS: Readonly<Record<ErrorCode, string>> = {
  invalid_arguments: "A query parameter is unknown or invalid. `detail` names the allowed ones.",
  unauthorized: "No valid bearer token. A personal API token or an OAuth access token is required.",
  forbidden:
    "The user or the credential may not read this resource: an admin turned the API off for members, or the credential was not allowed to read events or free/busy times.",
  not_found: "The API, or this resource, is not turned on for this deployment.",
  method_not_allowed: "Every resource is read-only.",
  conflict:
    "The event may not change: it has other attendees, is a whole series, is cancelled or is a block that slotmirror wrote. Or the account needs a new connection, or the `requestId` belongs to a call with other arguments or still runs. `reason` names which.",
  limit:
    "A daily limit is reached: the user's calls or rows, or the deployment's. `Retry-After` gives the seconds until it resets.",
  failed: "The server failed. Try again later.",
  not_ready: "The deployment has not finished its setup.",
};

/** The writes that a document lists. */
export interface WriteSet {
  /** The sync control: MCP_SYNC_WRITE_ENABLED=1. */
  sync?: boolean;
  /** The event writes: MCP_EVENTS_WRITE_ENABLED=1. */
  events?: boolean;
}

/** What a code means in a document with writes, where it differs from a document of reads. */
function writeErrorDescription(code: ErrorCode, { sync, events }: WriteSet): string | undefined {
  switch (code) {
    case "invalid_arguments":
      return "A query parameter or body argument is unknown or invalid, or the body is no JSON object. `detail` names the allowed ones.";
    case "forbidden": {
      const changes = [sync && "change the sync", events && "write events"].filter(Boolean);
      return `The user or the credential may not use this resource: an admin turned the API off for members, or the credential was not allowed to read events or free/busy times, or to ${changes.join(" or ")}.${events ? " Or the calendar is not open for event writes." : ""}`;
    }
    case "not_found": {
      const things =
        sync && events ? "rule, calendar or event" : events ? "calendar or event" : "rule";
      return `The API, or this resource, is not turned on for this deployment, or the ${things} is not one of the user's.`;
    }
    case "method_not_allowed":
      return events
        ? "The path does not take this method. A read answers GET only, a write its own method. `Allow` names the methods."
        : "A read answers GET only, a write POST only. `Allow` names the method.";
    case "limit":
      return events
        ? `A daily limit is reached: the user's calls, rows or event writes, or the deployment's.${sync ? " Or the user asked for a sync less than a minute ago." : ""} Or the calendar provider asked to wait. \`Retry-After\` gives the seconds to wait.`
        : "A daily limit is reached: the user's calls or rows, or the deployment's. Or the user asked for a sync less than a minute ago. `Retry-After` gives the seconds to wait.";
    default:
      return undefined;
  }
}

/** The errors that every operation can answer. 405 is left out: it is no answer of a GET. */
const OPERATION_ERRORS: readonly ErrorCode[] = [
  "invalid_arguments",
  "unauthorized",
  "forbidden",
  "not_found",
  "limit",
  "failed",
  "not_ready",
];

/** The errors that an event write can answer as well. */
const EVENT_WRITE_ERRORS: readonly ErrorCode[] = [...OPERATION_ERRORS, "conflict"];

/** Why an event write met a conflict: the `reason` of its problem. */
const CONFLICT_REASONS = [
  "request_reused",
  "request_running",
  "reconnect",
  "not_found",
  "cancelled",
  "slotmirror_block",
  "series_master",
  "has_attendees",
] as const satisfies readonly ConflictReason[];

/** The codes that a document names: "conflict" only where event writes exist. */
function codesOf({ events }: WriteSet): ErrorCode[] {
  return (Object.keys(ERROR_STATUS) as ErrorCode[]).filter((code) => events || code !== "conflict");
}

function problemSchema(set: WriteSet) {
  return {
    type: "object",
    description: "An RFC 9457 problem. Clients act on `code`; `detail` is text for people.",
    properties: {
      type: { type: "string", const: "about:blank" },
      title: { type: "string", description: "The HTTP reason phrase of `status`." },
      status: { type: "integer" },
      code: { type: "string", enum: codesOf(set) },
      detail: {
        type: "string",
        description: "What happened, in English or German after `Accept-Language`.",
      },
      ...(set.events
        ? {
            reason: {
              type: "string",
              enum: CONFLICT_REASONS,
              description: "Only with `code` conflict: why the event write may not run.",
            },
          }
        : {}),
    },
    required: ["type", "title", "status", "code", "detail"],
  };
}

function errorResponse(code: ErrorCode, set: WriteSet) {
  const headers =
    code === "limit"
      ? { "Retry-After": { description: "Seconds to wait.", schema: { type: "integer" } } }
      : code === "unauthorized"
        ? { "WWW-Authenticate": { description: "`Bearer`.", schema: { type: "string" } } }
        : undefined;
  return {
    description:
      (set.sync || set.events ? writeErrorDescription(code, set) : undefined) ??
      ERROR_DESCRIPTIONS[code],
    ...(headers ? { headers } : {}),
    content: {
      "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } },
    },
  };
}

/** The query parameters of an operation: its arguments, each with its own schema. */
function parametersOf(operation: Operation) {
  const required = new Set(operation.inputSchema.required);
  return Object.entries(operation.inputSchema.properties).map(([name, property]) => {
    const { description, ...schema } = property as { description?: string };
    return {
      name,
      in: "query",
      required: required.has(name),
      ...(description ? { description } : {}),
      schema,
    };
  });
}

/** The names of the path parameters of a write, such as `ruleId` in `/rules/{ruleId}/pause`. */
function pathNames(operation: Operation): string[] {
  return [...operation.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? "");
}

/** The path parameters of a write, and its other arguments as a JSON body. */
function writeInputOf(operation: Operation) {
  const inPath = pathNames(operation);
  const entries = Object.entries(operation.inputSchema.properties);
  const parameters = entries
    .filter(([name]) => inPath.includes(name))
    .map(([name, property]) => {
      const { description, ...schema } = property as { description?: string };
      return {
        name,
        in: "path",
        required: true,
        ...(description ? { description } : {}),
        schema,
      };
    });
  const body = entries.filter(([name]) => !inPath.includes(name));
  const required = (operation.inputSchema.required ?? []).filter((name) => !inPath.includes(name));
  const requestBody =
    body.length === 0
      ? undefined
      : {
          required: required.length > 0,
          description:
            required.length > 0
              ? "The arguments as a JSON object."
              : "The arguments as a JSON object. An empty body takes every default.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: Object.fromEntries(body),
                ...(required.length > 0 ? { required } : {}),
                additionalProperties: false,
              },
            },
          },
        };
  return { parameters, ...(requestBody ? { requestBody } : {}) };
}

function errorRefs(codes: readonly ErrorCode[]) {
  return Object.fromEntries(
    codes.map((code) => [String(ERROR_STATUS[code]), { $ref: `#/components/responses/${code}` }]),
  );
}

const READ_DESCRIPTION =
  "Read-only access to the data of one user of a slotmirror deployment: accounts, calendars, sync rules, sync status and, if allowed, free/busy times and calendar events. Each resource answers as the MCP tool named by its `operationId`, with the same fields and limits.";
const DATA =
  "Access to the data of one user of a slotmirror deployment: accounts, calendars, sync rules, sync status and, if allowed, free/busy times and calendar events.";
const SYNC_WRITES =
  "A credential that the user allowed to change the sync can also start syncs and pause or resume rules, with POST.";
const EVENT_WRITES =
  "A credential that the user allowed to write events can also create, change and delete events, with POST, PATCH and DELETE, in calendars that the user opened for it.";
const SAME_AS_MCP =
  "Each resource answers as the MCP tool named by its `operationId`, with the same fields and limits.";

export function descriptionOf({ sync, events }: WriteSet): string {
  if (!sync && !events) return READ_DESCRIPTION;
  return [DATA, sync && SYNC_WRITES, events && EVENT_WRITES, SAME_AS_MCP].filter(Boolean).join(" ");
}

/** Whether a document with `set` lists the write `operation`. */
export function listed(operation: Operation, { sync, events }: WriteSet): boolean {
  return operation.permission === "events:write" ? Boolean(events) : Boolean(sync);
}

/** The components of a document: the same security scheme, and the problem and answers of `set`. */
export function componentsOf(set: WriteSet) {
  return {
    securitySchemes: {
      bearer: {
        type: "http",
        scheme: "bearer",
        description: "A personal API token (`sm_pat_...`) or an OAuth access token (`sm_oat_...`).",
      },
    },
    schemas: { Problem: problemSchema(set) },
    responses: Object.fromEntries(codesOf(set).map((code) => [code, errorResponse(code, set)])),
  };
}

/**
 * The document. With an empty `set`, it lists the reads only, as before writes existed; else it
 * also lists the writes of the set, each with its method. With event writes, `list_events` answers
 * with the `eventId` of each event.
 */
export function buildOpenApiDocument(operations: readonly Operation[], set: WriteSet = {}) {
  const { mcp } = messagesFor("en");
  const paths: Record<string, Record<string, object>> = {};
  for (const operation of operations.filter((candidate) => !candidate.write)) {
    const answer = (set.events && operation.withEventWrites) || operation;
    paths[operation.path] = {
      get: {
        operationId: operation.name,
        summary: mcp.titles[operation.name],
        description: mcp.tools[operation.name],
        parameters: parametersOf(operation),
        responses: {
          "200": {
            description: mcp.titles[operation.name],
            content: { "application/json": { schema: answer.outputSchema } },
          },
          ...errorRefs(OPERATION_ERRORS),
        },
      },
    };
  }
  for (const operation of operations.filter(
    (candidate) => candidate.write && listed(candidate, set),
  )) {
    const method = (operation.write?.method ?? "POST").toLowerCase();
    paths[operation.path] = {
      ...paths[operation.path],
      [method]: {
        operationId: operation.name,
        summary: mcp.titles[operation.name],
        description: mcp.tools[operation.name],
        ...writeInputOf(operation),
        responses: {
          "200": {
            description: mcp.titles[operation.name],
            content: { "application/json": { schema: operation.outputSchema } },
          },
          ...errorRefs(
            operation.permission === "events:write" ? EVENT_WRITE_ERRORS : OPERATION_ERRORS,
          ),
        },
      },
    };
  }
  paths[OPENAPI_PATH] = {
    get: {
      operationId: "get_openapi_document",
      summary: "This document",
      security: [],
      responses: {
        "200": {
          description: "The OpenAPI document of this API.",
          content: { "application/json": { schema: { type: "object" } } },
        },
        "404": { $ref: "#/components/responses/not_found" },
      },
    },
  };
  return {
    openapi: OPENAPI_VERSION,
    info: {
      title: "slotmirror REST API",
      version: "1",
      description: descriptionOf(set),
      license: { name: "AGPL-3.0-only", identifier: "AGPL-3.0-only" },
    },
    servers: [{ url: "/api/v1" }],
    security: [{ bearer: [] }],
    paths,
    components: componentsOf(set),
  };
}
