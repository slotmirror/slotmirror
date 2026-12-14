import {
  ERROR_CODES,
  OPERATION_METHODS,
  OPERATION_PATHS,
  type OperationName,
  type Operations,
  type Problem,
} from "./api.gen.ts";

/**
 * A typed client of the REST API `/api/v1` of one slotmirror deployment: the reads and, where the
 * deployment offers them, the writes. It has one function per operation, and its types come from the OpenAPI document (`api.gen.ts`). It uses
 * only web APIs, so it runs in Node, a browser or a Worker.
 *
 * A call never throws for an answer of the server or a failed connection: it returns a result
 * that names the error. Only `createClient` throws, for a wrong `baseUrl`, token, user agent or
 * timeout. Its message never names the token.
 */

export type ErrorCode = Problem["code"];

/**
 * An `application/problem+json` answer. `code` is a code of the error catalog, or a newer code
 * that this client does not know yet; `isErrorCode` tells them apart.
 */
export type ApiProblem = Omit<Problem, "code"> & { code: string };

/** The transport. `globalThis.fetch` by default; tests and other runtimes pass their own. */
export type Fetch = (request: Request) => Promise<Response>;

export interface ClientOptions {
  /** The address of the deployment, for example `https://sync.example.com`. */
  baseUrl: string;
  /** A personal API token (`sm_pat_...`) or an OAuth access token (`sm_oat_...`). */
  token: string;
  fetch?: Fetch;
  /** Milliseconds until a call gives up, a whole number from 0 to 2147483647. Default: 30 000. */
  timeoutMs?: number;
  /** The `User-Agent` header, for example `slotmirror-cli/0.1.0`. */
  userAgent?: string;
}

/** Why a call has no answer. */
export type ApiError =
  /** The API refused or failed the call, with a code of its error catalog. */
  | {
      kind: "problem";
      status: number;
      problem: ApiProblem;
      body: string;
      /** Seconds from `Retry-After`, sent with the code `limit`. */
      retryAfterSeconds?: number;
    }
  /** No answer: the address did not resolve, refused the connection or timed out. */
  | { kind: "network"; message: string }
  /**
   * A redirect, which the client does not follow: it would send the token on. `location` is
   * null where the runtime hides it (a browser).
   */
  | { kind: "redirect"; status: number; location: string | null }
  /** An answer that is not the REST API's, for example the HTML page of a proxy. */
  | { kind: "unexpected"; status: number; contentType: string; body: string };

/**
 * The outcome of a call. `body` is the answer as the server sent it, so that a caller can pass it
 * on unchanged.
 */
export type Result<T> = { ok: true; data: T; body: string } | { ok: false; error: ApiError };

export interface SlotmirrorClient {
  listAccounts(): Promise<Result<Operations["list_accounts"]["answer"]>>;
  listCalendars(): Promise<Result<Operations["list_calendars"]["answer"]>>;
  listRules(): Promise<Result<Operations["list_rules"]["answer"]>>;
  getSyncStatus(): Promise<Result<Operations["get_sync_status"]["answer"]>>;
  listEvents(
    parameters?: Operations["list_events"]["parameters"],
  ): Promise<Result<Operations["list_events"]["answer"]>>;
  getFreeBusy(
    parameters?: Operations["get_free_busy"]["parameters"],
  ): Promise<Result<Operations["get_free_busy"]["answer"]>>;
  findFreeTime(
    parameters: Operations["find_free_time"]["parameters"],
  ): Promise<Result<Operations["find_free_time"]["answer"]>>;
  /** Only with MCP_SYNC_WRITE_ENABLED=1 on the deployment. */
  triggerSync(
    body?: NonNullable<Operations["trigger_sync"]["body"]>,
  ): Promise<Result<Operations["trigger_sync"]["answer"]>>;
  pauseRule(
    ruleId: string,
    body?: NonNullable<Operations["pause_rule"]["body"]>,
  ): Promise<Result<Operations["pause_rule"]["answer"]>>;
  resumeRule(ruleId: string): Promise<Result<Operations["resume_rule"]["answer"]>>;
  /** Only with MCP_EVENTS_WRITE_ENABLED=1 on the deployment. */
  createEvent(
    body: NonNullable<Operations["create_event"]["body"]>,
  ): Promise<Result<Operations["create_event"]["answer"]>>;
  updateEvent(
    eventId: string,
    body?: NonNullable<Operations["update_event"]["body"]>,
  ): Promise<Result<Operations["update_event"]["answer"]>>;
  deleteEvent(
    eventId: string,
    body?: NonNullable<Operations["delete_event"]["body"]>,
  ): Promise<Result<Operations["delete_event"]["answer"]>>;
}

/** The client function of each operation. A test fails if an operation has none. */
export const CLIENT_FUNCTIONS: { readonly [N in OperationName]: keyof SlotmirrorClient } = {
  list_accounts: "listAccounts",
  list_calendars: "listCalendars",
  list_rules: "listRules",
  get_sync_status: "getSyncStatus",
  list_events: "listEvents",
  get_free_busy: "getFreeBusy",
  find_free_time: "findFreeTime",
  trigger_sync: "triggerSync",
  pause_rule: "pauseRule",
  resume_rule: "resumeRule",
  create_event: "createEvent",
  update_event: "updateEvent",
  delete_event: "deleteEvent",
};

export const API_BASE_PATH = "/api/v1";

const DEFAULT_TIMEOUT_MS = 30_000;
/** The largest delay of a timer: 2^31 - 1 ms, about 24.8 days. */
const MAX_TIMEOUT_MS = 2_147_483_647;
/** Requests whose call has not ended yet, held so that their timeout abort can reach them. */
const inFlight = new Set<Request>();
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const KNOWN_CODES: ReadonlySet<string> = new Set(ERROR_CODES);
/** Visible ASCII. Anything else is not a token, and a line break would end the header. */
const TOKEN_TEXT = /^[\x21-\x7e]+$/;
/** Visible ASCII and the space. */
const HEADER_TEXT = /^[\x20-\x7e]+$/;

/** Whether `code` is a code of the error catalog that this client knows. */
export function isErrorCode(code: string): code is ErrorCode {
  return KNOWN_CODES.has(code);
}

/** Whether `token` can be a token: visible ASCII only, no space or line break. */
export function isTokenText(token: string): boolean {
  return TOKEN_TEXT.test(token);
}

/**
 * The URL of the API below a deployment's address. A token goes over HTTPS only; plain HTTP is
 * allowed for a deployment on this machine (`pnpm dev`).
 */
export function apiBaseUrl(baseUrl: string): URL {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new TypeError(`"${baseUrl}" is not a URL. Use the address of the deployment.`);
  }
  if (url.username || url.password) {
    throw new TypeError("The address must not contain a user name or password.");
  }
  const loopback = LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new TypeError("The address must start with https:// (http:// only for localhost).");
  }
  url.search = "";
  url.hash = "";
  url.pathname = `${url.pathname.replace(/\/+$/, "")}${API_BASE_PATH}`;
  return url;
}

/** The query string of the parameters. A list repeats its name, as the API expects. */
function queryOf(parameters: Readonly<Record<string, unknown>>): URLSearchParams {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(parameters)) {
    if (value === undefined) continue;
    for (const item of Array.isArray(value) ? value : [value]) query.append(name, String(item));
  }
  return query;
}

/** The arguments of one call: values for the path, the query string and the JSON body. */
interface CallArguments {
  path?: Readonly<Record<string, string>>;
  query?: Readonly<Record<string, unknown>>;
  body?: object | undefined;
}

/** The path of an operation with its `{name}` parts replaced by the encoded values. */
function pathOf(template: string, values: Readonly<Record<string, string>> = {}): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) =>
    encodeURIComponent(values[name] ?? ""),
  );
}

function isProblem(value: unknown): value is ApiProblem {
  if (typeof value !== "object" || value === null) return false;
  const { code, status, detail } = value as Record<string, unknown>;
  return typeof code === "string" && typeof status === "number" && typeof detail === "string";
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function networkMessage(error: unknown): string {
  if (error instanceof DOMException && error.name === "TimeoutError") return "The call timed out.";
  if (error instanceof Error) {
    // Node names a refused connection only in the cause's `code`, with an empty message.
    const cause = error.cause instanceof Error ? error.cause : undefined;
    const code = (cause as { code?: unknown } | undefined)?.code;
    const reason = cause?.message || (typeof code === "string" ? code : "");
    return reason ? `${error.message}: ${reason}` : error.message;
  }
  return String(error);
}

export function createClient(options: ClientOptions): SlotmirrorClient {
  const base = apiBaseUrl(options.baseUrl);
  // The message never names the token: a caller may print it.
  if (!isTokenText(options.token)) {
    throw new TypeError("The token holds a character that a token cannot hold, such as a space.");
  }
  if (options.userAgent !== undefined && !HEADER_TEXT.test(options.userAgent)) {
    throw new TypeError("The user agent must be visible ASCII.");
  }
  const transport: Fetch = options.fetch ?? ((request) => globalThis.fetch(request));
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // A timer turns a fraction into a whole number and a value above the maximum into 1 ms.
  if (!Number.isInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new TypeError(
      `The timeout must be a whole number of milliseconds from 0 to ${MAX_TIMEOUT_MS}.`,
    );
  }

  async function call<N extends OperationName>(
    name: N,
    { path, query = {}, body: payload }: CallArguments = {},
  ): Promise<Result<Operations[N]["answer"]>> {
    const url = new URL(base);
    url.pathname += pathOf(OPERATION_PATHS[name], path);
    url.search = queryOf(query).toString();
    const headers: Record<string, string> = {
      accept: "application/json, application/problem+json",
      authorization: `Bearer ${options.token}`,
    };
    if (options.userAgent) headers["user-agent"] = options.userAgent;
    if (payload !== undefined) headers["content-type"] = "application/json";
    // Outside the try: only an error of the transport becomes a network error with its message.
    // "manual", not "error": workerd refuses "error". A redirect ends the call below.
    // A Request follows the controller's signal only through a weak reference (nodejs/node#55428).
    // If nothing else holds the Request while the transport waits, a garbage collection drops it
    // and the abort never arrives. `inFlight` holds it until the call ends.
    const controller = new AbortController();
    const request = new Request(url, {
      method: OPERATION_METHODS[name],
      headers,
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      redirect: "manual",
      signal: controller.signal,
    });
    inFlight.add(request);
    const timer = setTimeout(
      () => controller.abort(new DOMException("The call timed out.", "TimeoutError")),
      timeoutMs,
    );
    let response: Response;
    let body: string;
    try {
      response = await transport(request);
      body = await response.text();
    } catch (error) {
      return { ok: false, error: { kind: "network", message: networkMessage(error) } };
    } finally {
      clearTimeout(timer);
      inFlight.delete(request);
    }
    // A browser hides a redirect as type "opaqueredirect"; workerd's types do not know it.
    const type: string = response.type;
    if (type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
      const location = response.headers.get("location");
      return { ok: false, error: { kind: "redirect", status: response.status, location } };
    }
    const contentType = response.headers.get("content-type") ?? "";
    const json = parseJson(body);
    if (
      response.ok &&
      contentType.startsWith("application/json") &&
      typeof json === "object" &&
      json !== null
    ) {
      return { ok: true, data: json as Operations[N]["answer"], body };
    }
    if (!response.ok && contentType.startsWith("application/problem+json") && isProblem(json)) {
      const retryAfter = Number(response.headers.get("retry-after") ?? Number.NaN);
      const error: ApiError = { kind: "problem", status: response.status, problem: json, body };
      if (Number.isFinite(retryAfter)) error.retryAfterSeconds = retryAfter;
      return { ok: false, error };
    }
    return {
      ok: false,
      error: { kind: "unexpected", status: response.status, contentType, body },
    };
  }

  return {
    listAccounts: () => call("list_accounts"),
    listCalendars: () => call("list_calendars"),
    listRules: () => call("list_rules"),
    getSyncStatus: () => call("get_sync_status"),
    listEvents: (query = {}) => call("list_events", { query }),
    getFreeBusy: (query = {}) => call("get_free_busy", { query }),
    findFreeTime: (query) => call("find_free_time", { query }),
    triggerSync: (body) => call("trigger_sync", { body: body ?? {} }),
    pauseRule: (ruleId, body) => call("pause_rule", { path: { ruleId }, body: body ?? {} }),
    resumeRule: (ruleId) => call("resume_rule", { path: { ruleId } }),
    createEvent: (body) => call("create_event", { body }),
    updateEvent: (eventId, body) => call("update_event", { path: { eventId }, body: body ?? {} }),
    deleteEvent: (eventId, body) => call("delete_event", { path: { eventId }, body: body ?? {} }),
  };
}
