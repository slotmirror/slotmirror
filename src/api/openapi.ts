import { messagesFor } from "../i18n";
import { ERROR_STATUS, type ErrorCode } from "./errors";
import type { Operation } from "./operations";

/**
 * The OpenAPI 3.1 document of the REST API, built from the operation catalog. It runs at build
 * time only: `pnpm openapi:generate` writes `src/api/openapi.json`, which the Worker serves as it
 * is, and a test fails if the file and this function differ. The document is English, as the API
 * reference on the website is.
 */

const OPENAPI_VERSION = "3.1.1";

/** What each code means for a client, as the docs page explains it. */
const ERROR_DESCRIPTIONS: Readonly<Record<ErrorCode, string>> = {
  invalid_arguments: "A query parameter is unknown or invalid. `detail` names the allowed ones.",
  unauthorized: "No valid bearer token. A personal API token or an OAuth access token is required.",
  forbidden:
    "The user or the credential may not read this resource: an admin turned the API off for members, or the credential was not allowed to read events or free/busy times.",
  not_found: "The API, or this resource, is not turned on for this deployment.",
  method_not_allowed: "Every resource is read-only.",
  limit:
    "A daily limit is reached: the user's calls or rows, or the deployment's. `Retry-After` gives the seconds until it resets.",
  failed: "The server failed. Try again later.",
  not_ready: "The deployment has not finished its setup.",
};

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

const PROBLEM_SCHEMA = {
  type: "object",
  description: "An RFC 9457 problem. Clients act on `code`; `detail` is text for people.",
  properties: {
    type: { type: "string", const: "about:blank" },
    title: { type: "string", description: "The HTTP reason phrase of `status`." },
    status: { type: "integer" },
    code: { type: "string", enum: Object.keys(ERROR_STATUS) },
    detail: {
      type: "string",
      description: "What happened, in English or German after `Accept-Language`.",
    },
  },
  required: ["type", "title", "status", "code", "detail"],
};

function errorResponse(code: ErrorCode) {
  const headers =
    code === "limit"
      ? { "Retry-After": { description: "Seconds to wait.", schema: { type: "integer" } } }
      : code === "unauthorized"
        ? { "WWW-Authenticate": { description: "`Bearer`.", schema: { type: "string" } } }
        : undefined;
  return {
    description: ERROR_DESCRIPTIONS[code],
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

export function buildOpenApiDocument(operations: readonly Operation[]) {
  const { mcp } = messagesFor("en");
  const paths: Record<string, object> = {};
  for (const operation of operations) {
    paths[operation.path] = {
      get: {
        operationId: operation.name,
        summary: mcp.titles[operation.name],
        description: mcp.tools[operation.name],
        parameters: parametersOf(operation),
        responses: {
          "200": {
            description: mcp.titles[operation.name],
            content: { "application/json": { schema: operation.outputSchema } },
          },
          ...Object.fromEntries(
            OPERATION_ERRORS.map((code) => [
              String(ERROR_STATUS[code]),
              { $ref: `#/components/responses/${code}` },
            ]),
          ),
        },
      },
    };
  }
  paths["/openapi.json"] = {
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
      description:
        "Read-only access to the data of one user of a slotmirror deployment: accounts, calendars, sync rules, sync status and, if allowed, free/busy times and calendar events. Each resource answers as the MCP tool named by its `operationId`, with the same fields and limits.",
      license: { name: "AGPL-3.0-only", identifier: "AGPL-3.0-only" },
    },
    servers: [{ url: "/api/v1" }],
    security: [{ bearer: [] }],
    paths,
    components: {
      securitySchemes: {
        bearer: {
          type: "http",
          scheme: "bearer",
          description:
            "A personal API token (`sm_pat_...`) or an OAuth access token (`sm_oat_...`).",
        },
      },
      schemas: { Problem: PROBLEM_SCHEMA },
      responses: Object.fromEntries(
        (Object.keys(ERROR_STATUS) as ErrorCode[]).map((code) => [code, errorResponse(code)]),
      ),
    },
  };
}
