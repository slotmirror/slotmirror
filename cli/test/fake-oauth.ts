import type { Fetch } from "../src/client/index.ts";
import {
  StoreBlocked,
  StoreUnavailable,
  type CallbackAnswer,
  type CallbackListener,
  type Lock,
  type SecretStore,
} from "../src/login/index.ts";

/** Fakes for `slotmirror login`: an OAuth server, a keychain in memory, a listener and a lock. */

export const ORIGIN = "https://sync.example.com";
export const PORT = 49_152;

export interface FakeServerOptions {
  scopes?: string[];
  /** The scopes that the consent page grants. Default: the read scope only. */
  granted?: string;
  issuer?: string;
  /** Moves one endpoint in the metadata to another address. */
  moved?: { endpoint: "token_endpoint" | "registration_endpoint"; to: string };
  metadataStatus?: number;
  revocation?: boolean;
}

/**
 * The OAuth endpoints of a deployment, as src/mcp-oauth.ts answers them: refresh tokens rotate, and
 * a spent refresh token is refused.
 */
export function fakeServer(options: FakeServerOptions = {}) {
  const requests: { method: string; path: string; body: string }[] = [];
  let challenge: string | undefined;
  let counter = 0;
  /** The refresh token that the server accepts next, per client. */
  const live = new Map<string, string>();
  const issued: string[] = [];
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  function tokens(clientId: string) {
    counter += 1;
    const access = `sm_oat_access-${counter}`;
    const refresh = `sm_ort_refresh-${counter}`;
    live.set(clientId, refresh);
    issued.push(access, refresh);
    return json(200, {
      access_token: access,
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: refresh,
      scope: options.granted ?? "mcp:read",
    });
  }

  const fetch: Fetch = async (request) => {
    const url = new URL(request.url);
    const body = await request.text();
    requests.push({ method: request.method, path: url.pathname, body });
    if (url.pathname === "/.well-known/oauth-authorization-server") {
      if (options.metadataStatus) return json(options.metadataStatus, { error: "nope" });
      const issuer = options.issuer ?? ORIGIN;
      return json(200, {
        issuer,
        authorization_endpoint: `${issuer}/oauth/authorize`,
        token_endpoint: `${issuer}/oauth/token`,
        registration_endpoint: `${issuer}/oauth/register`,
        ...(options.revocation === false ? {} : { revocation_endpoint: `${issuer}/oauth/revoke` }),
        ...(options.moved ? { [options.moved.endpoint]: options.moved.to } : {}),
        response_types_supported: ["code"],
        code_challenge_methods_supported: ["S256"],
        scopes_supported: options.scopes ?? ["mcp:read", "mcp:freebusy", "mcp:events"],
        authorization_response_iss_parameter_supported: true,
      });
    }
    if (url.pathname === "/oauth/register") {
      return json(201, { client_id: `smc_client-${requests.length}` });
    }
    const form = new URLSearchParams(body);
    if (url.pathname === "/oauth/token") {
      const clientId = form.get("client_id") ?? "";
      if (form.get("grant_type") === "authorization_code") {
        const verifier = form.get("code_verifier") ?? "";
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
        const expected = Buffer.from(digest).toString("base64url");
        if (form.get("code") !== "code-1" || expected !== challenge) {
          return json(400, { error: "invalid_grant" });
        }
        return tokens(clientId);
      }
      if (live.get(clientId) !== form.get("refresh_token"))
        return json(400, { error: "invalid_grant" });
      return tokens(clientId);
    }
    if (url.pathname === "/oauth/revoke") {
      live.delete(form.get("client_id") ?? "");
      return new Response(null, { status: 200 });
    }
    return json(404, { error: "not_found" });
  };

  return {
    fetch,
    requests,
    issued,
    live,
    /** The browser opened the authorization URL: the server keeps its challenge. */
    authorize(address: string) {
      challenge = new URL(address).searchParams.get("code_challenge") ?? undefined;
    },
    calls: (path: string) => requests.filter((request) => request.path === path),
  };
}

/**
 * A keychain in memory. `unavailable: "missing"` makes it behave as a missing `secret-tool`;
 * `"blocked"` as a Windows keychain that this session cannot use (SSH, constrained PowerShell).
 */
export function memoryStore(name: string, unavailable?: "missing" | "blocked") {
  const refuse = () =>
    Promise.reject(
      unavailable === "blocked"
        ? new StoreBlocked(`${name} is blocked.`)
        : new StoreUnavailable(`${name} is missing.`),
    );
  const values = new Map<string, string>();
  let reads = 0;
  const store: SecretStore = {
    name,
    get(key) {
      reads += 1;
      if (unavailable) return refuse();
      return Promise.resolve(values.get(key));
    },
    set(key, value) {
      if (unavailable) return refuse();
      values.set(key, value);
      return Promise.resolve();
    },
    delete(key) {
      if (unavailable) return refuse();
      return Promise.resolve(values.delete(key));
    },
  };
  return { store, values, reads: () => reads };
}

/** A listener that a test drives: `answer` plays the browser's redirect back. */
export function fakeListener() {
  let handler: ((query: URLSearchParams) => CallbackAnswer) | undefined;
  const state = { closed: false, path: "" };
  const listener: CallbackListener = {
    listen(path, onCallback) {
      state.path = path;
      handler = onCallback;
      return Promise.resolve({
        port: PORT,
        close: () => {
          state.closed = true;
          return Promise.resolve();
        },
      });
    },
  };
  const answer = (query: Record<string, string>): CallbackAnswer => {
    if (!handler) throw new Error("nothing listens");
    return handler(new URLSearchParams(query));
  };
  return { listener, answer, state };
}

/** A lock in one process: tasks of the same key run one after the other. */
export function memoryLock() {
  const tails = new Map<string, Promise<unknown>>();
  const held: string[] = [];
  const lock: Lock = {
    withLock(key, task) {
      const previous = tails.get(key) ?? Promise.resolve();
      const run = previous.then(async () => {
        held.push(key);
        return task();
      });
      tails.set(
        key,
        run.catch(() => undefined),
      );
      return run;
    },
  };
  return { lock, held };
}
