import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import * as z from "zod/mini";
import { apiMessages, authenticate, callErrorText, invokeOperation, OPERATIONS } from "./api";
import type { Operation } from "./api";
import type { AppEnv } from "./app-env";
import { APP_NAME } from "./brand";
import {
  mcpEnabled,
  mcpEventsWriteEnabled,
  mcpSyncWriteEnabled,
  permissionOffered,
  setupStatus,
} from "./config";
import { OAUTH_SCOPE, oauthIssuer, resourceMetadataUrl } from "./mcp-oauth";
import type { Messages } from "./i18n";
import { can } from "./permissions";
import { log } from "./telemetry";
import { buildVersionLabel } from "./version";

/**
 * MCP server over Streamable HTTP. Its tools read, except the sync control tools, which exist only
 * with MCP_SYNC_WRITE_ENABLED=1, and the event writes, which exist only with
 * MCP_EVENTS_WRITE_ENABLED=1. Each POST gets one JSON answer: no sessions, no SSE.
 * The protocol is written by hand, as for Graph and Google: the official SDK adds 109 KB gzip to a
 * Worker of 189 KB. It serves both protocol eras, because a request with `_meta` selects 2026-07-28
 * and anything else the `initialize` handshake of older revisions.
 *
 * The route runs before the language and session middleware and never reads a cookie. The user comes
 * only from the bearer token, and no tool takes a user as an argument.
 */

const MODERN_VERSION = "2026-07-28";
// 2025-03-26 is left out: its servers must accept JSON-RPC batches, and this one takes one message.
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18"];
const VERSIONS = [MODERN_VERSION, ...LEGACY_VERSIONS];
const VERSION_META = "io.modelcontextprotocol/protocolVersion";
const SERVER_INFO_META = "io.modelcontextprotocol/serverInfo";

const MAX_BODY_BYTES = 64 * 1024;
const CACHE_TTL_MS = 3_600_000;

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;
const SERVER_ERROR = -32000;
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_VERSION = -32022;

export const messageSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.optional(z.union([z.string(), z.number()])),
  method: z.string(),
  params: z.optional(z.record(z.string(), z.unknown())),
});

type RequestId = string | number | undefined;

const SERVER_INFO = () => ({ name: APP_NAME, version: buildVersionLabel() ?? "dev" });

/**
 * The tools the request may see and call. A tool the user may not call does not exist. Both the
 * user's role and the credential decide: a token or app that the user did not allow to read events
 * does not see `list_events`, and neither does any credential without MCP_EVENTS_ENABLED=1. The
 * same holds for the free/busy tools, `freebusy:read` and MCP_FREEBUSY_ENABLED=1, for the sync
 * control tools, `sync:write` and MCP_SYNC_WRITE_ENABLED=1, and for the event writes,
 * `events:write` and MCP_EVENTS_WRITE_ENABLED=1.
 */
function toolsOf(c: Context<AppEnv>): Operation[] {
  // `mayCall` looks only at these two fields of a tool, and many tools share them. A decision is
  // the most expensive part of the list, so each pair is decided once per request.
  const decided = new Map<string, boolean>();
  return OPERATIONS.filter((tool) => {
    const needs = `${tool.permission} ${tool.roleAlsoNeeds ?? ""}`;
    const allowed = decided.get(needs) ?? mayCall(c, tool);
    decided.set(needs, allowed);
    return allowed;
  });
}

/** Whether the request may see and call one tool. The flag comes first: it costs no decision. */
function mayCall(c: Context<AppEnv>, tool: Operation): boolean {
  const user = c.get("user");
  const credential = c.get("credential");
  if (!user || !credential) throw new Error("the MCP route requires a user and a credential");
  if (!permissionOffered(c.env, tool.permission)) return false;
  // The web pages guard the same change with this permission of the role.
  if (tool.roleAlsoNeeds && !can(user, tool.roleAlsoNeeds)) return false;
  return can(user, tool.permission, credential);
}

function messages(c: Context<AppEnv>): Messages["mcp"] {
  return apiMessages(c.req.raw).mcp;
}

/** The instructions name the writing tools only where the deployment offers them. */
function instructions(c: Context<AppEnv>): string {
  const t = messages(c);
  if (mcpEventsWriteEnabled(c.env)) return t.instructionsWithEventWrites;
  return mcpSyncWriteEnabled(c.env) ? t.instructionsWithSync : t.instructions;
}

function rpcError(
  c: Context<AppEnv>,
  status: 200 | 400 | 401 | 403 | 404 | 413 | 500 | 503,
  id: RequestId,
  code: number,
  message: string,
  data?: Record<string, unknown>,
) {
  return c.json(
    {
      jsonrpc: "2.0",
      ...(id === undefined ? {} : { id }),
      error: { code, message, ...(data ? { data } : {}) },
    },
    status,
  );
}

export const mcp = new Hono<AppEnv>();

/** The request's ID, if its body is a JSON-RPC message with one. Error answers carry it. */
function readableId(body: unknown): RequestId {
  const id = (body as { id?: unknown } | null)?.id;
  return typeof id === "string" || typeof id === "number" ? id : undefined;
}

/**
 * The deployment's origins for this route. Once PUBLIC_URL is set, only its origin counts: an
 * Origin that matches the Host header proves nothing under DNS rebinding.
 */
function mcpOrigins(c: Context<AppEnv>): string[] {
  const configured = c.env.PUBLIC_URL?.trim();
  if (!configured) return [new URL(c.req.url).origin];
  try {
    return [new URL(configured).origin];
  } catch {
    return []; // A malformed PUBLIC_URL admits no browser origin.
  }
}

/** The body as text if it ends within `MAX_BODY_BYTES`, or null. Reads no more than that. */
async function readCapped(request: Request): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

// A failure of D1 or of the code reaches the client as JSON-RPC, never as the app's HTML page.
mcp.onError(async (error, c) => {
  log.error("mcp.request_failed", {}, error);
  // Read the body only within the route's own size limit: D1 at its daily limit fails every
  // request before `bodyLimit` runs, and a large or endless body must not cost CPU then.
  let id: RequestId;
  try {
    const text = c.req.raw.bodyUsed ? await c.req.text() : await readCapped(c.req.raw);
    id = text && text.length <= MAX_BODY_BYTES ? readableId(JSON.parse(text)) : undefined;
  } catch {
    id = undefined;
  }
  return rpcError(c, 500, id, INTERNAL_ERROR, messages(c).errors.internal);
});

// Each check ends the request at its first failure. See the design: the order is the contract.
mcp.use("*", async (c, next) => {
  if (!mcpEnabled(c.env)) return c.notFound();
  c.header("Cache-Control", "no-store");
  const t = messages(c);
  const origin = c.req.header("origin");
  if (origin !== undefined && !mcpOrigins(c).includes(origin)) {
    return rpcError(c, 403, undefined, SERVER_ERROR, t.errors.forbiddenOrigin);
  }
  if (!setupStatus(c.env).ready) {
    return rpcError(c, 503, undefined, SERVER_ERROR, t.errors.notReady);
  }
  const authorization = c.req.header("authorization");
  const authenticated = await authenticate(c.req.raw, c.env);
  if (!authenticated) {
    const issuer = oauthIssuer(c.env, c.req.url);
    // RFC 6750: a request without credentials gets no error code, a refused token gets one.
    // The metadata URL lets a client find the authorization server (RFC 9728 5.1).
    const metadata = `resource_metadata="${resourceMetadataUrl(issuer)}", scope="${OAUTH_SCOPE}"`;
    c.header(
      "WWW-Authenticate",
      authorization ? `Bearer error="invalid_token", ${metadata}` : `Bearer ${metadata}`,
    );
    return rpcError(c, 401, undefined, SERVER_ERROR, t.errors.unauthorized);
  }
  // The token stays, as after a change of the access policy; the org's setting may come back.
  // No `insufficient_scope` challenge: a client would start a new authorization, which the
  // consent page refuses as well.
  const { user, credential } = authenticated;
  if (!can(user, "mcp:read")) {
    return rpcError(c, 403, undefined, SERVER_ERROR, t.errors.membersOff);
  }
  c.set("user", user);
  c.set("credential", credential);
  await next();
});

mcp.post(
  "/",
  bodyLimit({
    maxSize: MAX_BODY_BYTES,
    onError: (c) =>
      rpcError(
        c as Context<AppEnv>,
        413,
        undefined,
        SERVER_ERROR,
        messages(c as Context<AppEnv>).errors.tooLarge,
      ),
  }),
  async (c) => {
    const t = messages(c);
    let body: unknown;
    try {
      body = JSON.parse(await c.req.text());
    } catch {
      return rpcError(c, 400, undefined, PARSE_ERROR, t.errors.parse);
    }
    const parsed = messageSchema.safeParse(body);
    if (!parsed.success) {
      return rpcError(c, 400, readableId(body), INVALID_REQUEST, t.errors.invalidRequest);
    }
    const message = parsed.data;
    if (message.id === undefined) return c.body(null, 202);

    const meta = message.params?._meta as Record<string, unknown> | undefined;
    const requested = meta?.[VERSION_META];
    const header = c.req.header("mcp-protocol-version");
    if (requested !== undefined) {
      if (requested !== MODERN_VERSION) {
        return rpcError(c, 400, message.id, UNSUPPORTED_VERSION, t.errors.unsupportedVersion, {
          supported: VERSIONS,
          // The schema types `requested` as a string; echo nothing else.
          ...(typeof requested === "string" ? { requested } : {}),
        });
      }
      if (!modernHeadersMatch(c, header, message)) {
        return rpcError(c, 400, message.id, HEADER_MISMATCH, t.errors.headerMismatch);
      }
      return modern(c, message);
    }
    if (header === MODERN_VERSION) {
      return rpcError(c, 400, message.id, HEADER_MISMATCH, t.errors.headerMismatch);
    }
    if (header !== undefined && !LEGACY_VERSIONS.includes(header)) {
      return rpcError(c, 400, message.id, UNSUPPORTED_VERSION, t.errors.unsupportedVersion, {
        supported: VERSIONS,
        requested: header,
      });
    }
    return legacy(c, message);
  },
);

mcp.all("/", (c) => {
  c.header("Allow", "POST");
  return c.body(null, 405);
});

// Paths below /mcp end here, so that no request with a bearer token reaches the session middleware.
mcp.all("*", (c) => c.notFound());

type Message = z.infer<typeof messageSchema> & { id?: string | number };

/** The value of `Mcp-Name`: plain, or in the Base64 form for names that are not header-safe. */
function decodeName(value: string | undefined): string | undefined {
  const encoded = /^=\?base64\?(.*)\?=$/.exec(value ?? "")?.[1];
  if (encoded === undefined) return value;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)));
  } catch {
    return undefined;
  }
}

function modernHeadersMatch(
  c: Context<AppEnv>,
  version: string | undefined,
  message: Message,
): boolean {
  if (version !== MODERN_VERSION || c.req.header("mcp-method") !== message.method) return false;
  if (message.method !== "tools/call") return true;
  const name = message.params?.name;
  return typeof name === "string" && decodeName(c.req.header("mcp-name")) === name;
}

function toolList(c: Context<AppEnv>) {
  const t = messages(c);
  return toolsOf(c).map((tool) => ({
    name: tool.name,
    title: t.titles[tool.name],
    description: t.tools[tool.name],
    inputSchema: tool.inputSchema,
    outputSchema: ((mcpEventsWriteEnabled(c.env) && tool.withEventWrites) || tool).outputSchema,
    annotations: tool.write
      ? {
          readOnlyHint: false,
          destructiveHint: tool.write.destructive,
          idempotentHint: tool.write.idempotent,
          // The change reaches the calendars at the providers: an event write at once, a sync
          // control change in the accounts' alarms.
          openWorldHint: true,
        }
      : {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          // The tool reads the calendars at the providers, not only the deployment's database.
          openWorldHint: tool.source !== "d1",
        },
  }));
}

/** A result of a 2026-07-28 request: every result names its type and the server. */
function modernResult(c: Context<AppEnv>, id: RequestId, result: object) {
  return c.json({
    jsonrpc: "2.0",
    id,
    result: { ...result, resultType: "complete", _meta: { [SERVER_INFO_META]: SERVER_INFO() } },
  });
}

async function modern(c: Context<AppEnv>, message: Message) {
  const { id, method } = message;
  if (method === "server/discover") {
    return modernResult(c, id, {
      supportedVersions: VERSIONS,
      capabilities: { tools: {} },
      instructions: instructions(c),
      ttlMs: CACHE_TTL_MS,
      // The instructions follow Accept-Language, so a cache shared across clients must not reuse them.
      cacheScope: "private",
    });
  }
  if (method === "tools/list") {
    return modernResult(c, id, {
      tools: toolList(c),
      ttlMs: CACHE_TTL_MS,
      cacheScope: "private",
    });
  }
  if (method === "tools/call") {
    return callTool(c, message, (result) => modernResult(c, id, result));
  }
  return rpcError(c, 404, id, METHOD_NOT_FOUND, messages(c).errors.unknownMethod);
}

function legacyResult(c: Context<AppEnv>, id: RequestId, result: object) {
  return c.json({ jsonrpc: "2.0", id, result });
}

async function legacy(c: Context<AppEnv>, message: Message) {
  const { id, method } = message;
  if (method === "initialize") {
    const wanted = message.params?.protocolVersion;
    return legacyResult(c, id, {
      protocolVersion:
        typeof wanted === "string" && LEGACY_VERSIONS.includes(wanted)
          ? wanted
          : LEGACY_VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO(),
      instructions: instructions(c),
    });
  }
  if (method === "ping") return legacyResult(c, id, {});
  if (method === "tools/list") return legacyResult(c, id, { tools: toolList(c) });
  if (method === "tools/call") {
    return callTool(c, message, (result) => legacyResult(c, id, result));
  }
  return rpcError(c, 200, id, METHOD_NOT_FOUND, messages(c).errors.unknownMethod);
}

async function callTool(
  c: Context<AppEnv>,
  message: Message,
  respond: (result: object) => Response,
) {
  const t = messages(c);
  // Decide only the named tool, not every tool of the list.
  const tool = OPERATIONS.find((candidate) => candidate.name === message.params?.name);
  if (!tool || !mayCall(c, tool))
    return rpcError(c, 200, message.id, INVALID_PARAMS, t.errors.unknownTool);
  const user = c.get("user");
  if (!user) throw new Error("the MCP route requires a user");
  // Since 2025-11-25, input errors are tool errors: the model reads them and can correct the call.
  // Limits and failures are tool errors too, so that the agent can tell the user what happened.
  const outcome = await invokeOperation(c.env, user, tool, message.params?.arguments ?? {});
  if ("error" in outcome) {
    return respond({
      content: [{ type: "text", text: callErrorText(t.errors, outcome.error) }],
      isError: true,
    });
  }
  const { data } = outcome;
  return respond({
    content: [{ type: "text", text: JSON.stringify(data) }],
    structuredContent: data,
  });
}
