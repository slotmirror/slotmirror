import { isTokenText, type Fetch } from "../client/index.ts";

/**
 * The OAuth 2.1 calls of `slotmirror login` against a deployment: metadata (RFC 8414), dynamic
 * client registration (RFC 7591), the code flow with PKCE S256, refresh and revocation (RFC 7009).
 * Web APIs only. No call follows a redirect, so that a token goes only to the deployment.
 */

export interface ServerMetadata {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint: string;
  revocationEndpoint: string | undefined;
  scopes: readonly string[];
  /** The server puts `iss` into its answer to the redirect (RFC 9207); the client must check it. */
  issInResponse: boolean;
}

/** The answer of the token endpoint. `expiresAt` is in milliseconds since the epoch. */
export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  scopes: readonly string[];
}

export type OAuthFailure =
  /** No answer: the address did not resolve, refused the connection or timed out. */
  | { kind: "network"; message: string }
  /** An OAuth error answer, such as `invalid_grant`. */
  | { kind: "refused"; status: number; error: string }
  /** An answer that is not the one OAuth defines, or that breaks a rule of this client. */
  | { kind: "unexpected"; status: number; detail: string };

export type OAuthResult<T> = { ok: true; value: T } | { ok: false; failure: OAuthFailure };

export const REQUEST_TIMEOUT_MS = 15_000;
export const METADATA_PATH = "/.well-known/oauth-authorization-server";
export const CLIENT_NAME = "slotmirror CLI";

/** Requests whose call has not ended, held so that their timeout abort reaches them (#202). */
const inFlight = new Set<Request>();

interface Answer {
  status: number;
  json: Record<string, unknown> | undefined;
}

async function send(fetch: Fetch, url: string, init: RequestInit): Promise<OAuthResult<Answer>> {
  const controller = new AbortController();
  const request = new Request(url, {
    ...init,
    headers: { accept: "application/json", ...(init.headers as Record<string, string>) },
    redirect: "manual",
    signal: controller.signal,
  });
  inFlight.add(request);
  const timer = setTimeout(
    () => controller.abort(new DOMException("The call timed out.", "TimeoutError")),
    REQUEST_TIMEOUT_MS,
  );
  let response: Response;
  let body: string;
  try {
    response = await fetch(request);
    body = await response.text();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, failure: { kind: "network", message } };
  } finally {
    clearTimeout(timer);
    inFlight.delete(request);
  }
  const type: string = response.type;
  if (type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
    const detail = "it answered with a redirect";
    return { ok: false, failure: { kind: "unexpected", status: response.status, detail } };
  }
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    json = undefined;
  }
  const object =
    typeof json === "object" && json !== null && !Array.isArray(json)
      ? (json as Record<string, unknown>)
      : undefined;
  return { ok: true, value: { status: response.status, json: object } };
}

/** The OAuth error of a refused call, or a failure that names the status. */
function refusal(answer: Answer): OAuthResult<never> {
  const error = answer.json?.["error"];
  if (answer.status >= 400 && typeof error === "string" && /^[\x20-\x7e]{1,100}$/.test(error)) {
    return { ok: false, failure: { kind: "refused", status: answer.status, error } };
  }
  const detail = "the answer is not an OAuth answer";
  return { ok: false, failure: { kind: "unexpected", status: answer.status, detail } };
}

const unexpected = (status: number, detail: string): OAuthResult<never> => ({
  ok: false,
  failure: { kind: "unexpected", status, detail },
});

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** An endpoint of the metadata, on the issuer's own origin. Anything else is refused. */
function endpoint(value: unknown, issuer: string): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    const url = new URL(value);
    // Userinfo would make `new Request` throw, and has no place in an endpoint.
    return url.origin === issuer && url.username === "" && url.password === "" ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The authorization server metadata of the deployment at `origin`. Its issuer must be `origin`
 * (RFC 8414 3.3), and every endpoint must be on that origin.
 */
export async function discover(fetch: Fetch, origin: string): Promise<OAuthResult<ServerMetadata>> {
  const sent = await send(fetch, `${origin}${METADATA_PATH}`, { method: "GET" });
  if (!sent.ok) return sent;
  const { status, json } = sent.value;
  if (status !== 200 || !json) return unexpected(status, "no OAuth metadata");
  const issuer = json["issuer"];
  if (issuer !== origin) {
    const named = typeof issuer === "string" ? issuer : "no issuer";
    return unexpected(status, `the metadata names ${named} as the issuer`);
  }
  const authorizationEndpoint = endpoint(json["authorization_endpoint"], origin);
  const tokenEndpoint = endpoint(json["token_endpoint"], origin);
  const registrationEndpoint = endpoint(json["registration_endpoint"], origin);
  if (!authorizationEndpoint || !tokenEndpoint || !registrationEndpoint) {
    return unexpected(status, "the metadata lacks an endpoint on the same address");
  }
  if (!strings(json["code_challenge_methods_supported"]).includes("S256")) {
    return unexpected(status, "the server does not offer PKCE with S256");
  }
  return {
    ok: true,
    value: {
      issuer: origin,
      authorizationEndpoint,
      tokenEndpoint,
      registrationEndpoint,
      revocationEndpoint: endpoint(json["revocation_endpoint"], origin),
      scopes: strings(json["scopes_supported"]),
      issInResponse: json["authorization_response_iss_parameter_supported"] === true,
    },
  };
}

/** Registers a public client: no secret, the code flow and refresh, one loopback redirect. */
export async function registerClient(
  fetch: Fetch,
  metadata: ServerMetadata,
  redirectUri: string,
): Promise<OAuthResult<string>> {
  const sent = await send(fetch, metadata.registrationEndpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: CLIENT_NAME,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }),
  });
  if (!sent.ok) return sent;
  const clientId = sent.value.json?.["client_id"];
  if (sent.value.status !== 201 && sent.value.status !== 200) return refusal(sent.value);
  if (typeof clientId !== "string" || !isTokenText(clientId)) {
    return unexpected(sent.value.status, "the registration has no client ID");
  }
  return { ok: true, value: clientId };
}

function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** 256 random bits as base64url: 43 characters. */
export const randomToken = (): string => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** The S256 code challenge of a verifier (RFC 7636 4.2). */
export async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export interface AuthorizationRequest {
  clientId: string;
  redirectUri: string;
  challenge: string;
  state: string;
  scopes: readonly string[];
}

/** The address that the browser opens. `resource` names the deployment (RFC 8707). */
export function authorizationUrl(metadata: ServerMetadata, request: AuthorizationRequest): string {
  const url = new URL(metadata.authorizationEndpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", request.clientId);
  url.searchParams.set("redirect_uri", request.redirectUri);
  url.searchParams.set("code_challenge", request.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", request.state);
  if (request.scopes.length > 0) url.searchParams.set("scope", request.scopes.join(" "));
  url.searchParams.set("resource", metadata.issuer);
  return url.toString();
}

function tokenSet(answer: Answer, now: number): OAuthResult<TokenSet> {
  if (answer.status !== 200) return refusal(answer);
  const json = answer.json ?? {};
  const access = json["access_token"];
  const refresh = json["refresh_token"];
  const type = json["token_type"];
  const expiresIn = json["expires_in"];
  const scope = json["scope"];
  if (
    typeof access !== "string" ||
    !isTokenText(access) ||
    typeof refresh !== "string" ||
    !isTokenText(refresh) ||
    typeof type !== "string" ||
    type.toLowerCase() !== "bearer" ||
    typeof expiresIn !== "number" ||
    !Number.isFinite(expiresIn) ||
    expiresIn <= 0
  ) {
    return unexpected(
      answer.status,
      "the token answer lacks a bearer token, refresh token or lifetime",
    );
  }
  return {
    ok: true,
    value: {
      accessToken: access,
      refreshToken: refresh,
      expiresAt: now + expiresIn * 1000,
      scopes: typeof scope === "string" ? scope.split(" ").filter(Boolean) : [],
    },
  };
}

async function tokenCall(
  fetch: Fetch,
  metadata: ServerMetadata,
  form: Record<string, string>,
  now: () => number,
): Promise<OAuthResult<TokenSet>> {
  const sent = await send(fetch, metadata.tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ ...form, resource: metadata.issuer }).toString(),
  });
  return sent.ok ? tokenSet(sent.value, now()) : sent;
}

export function exchangeCode(
  fetch: Fetch,
  metadata: ServerMetadata,
  input: { clientId: string; code: string; redirectUri: string; verifier: string },
  now: () => number,
): Promise<OAuthResult<TokenSet>> {
  return tokenCall(
    fetch,
    metadata,
    {
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      client_id: input.clientId,
      code_verifier: input.verifier,
    },
    now,
  );
}

/** A refresh. The server rotates the refresh token: the old one is spent after this call. */
export function refreshTokens(
  fetch: Fetch,
  metadata: ServerMetadata,
  input: { clientId: string; refreshToken: string },
  now: () => number,
): Promise<OAuthResult<TokenSet>> {
  return tokenCall(
    fetch,
    metadata,
    { grant_type: "refresh_token", refresh_token: input.refreshToken, client_id: input.clientId },
    now,
  );
}

/** Ends the grant of a refresh token at the server (RFC 7009). */
export async function revokeToken(
  fetch: Fetch,
  metadata: ServerMetadata,
  input: { clientId: string; refreshToken: string },
): Promise<OAuthResult<undefined>> {
  if (!metadata.revocationEndpoint) {
    return unexpected(0, "the deployment offers no revocation");
  }
  const sent = await send(fetch, metadata.revocationEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      token: input.refreshToken,
      token_type_hint: "refresh_token",
      client_id: input.clientId,
    }).toString(),
  });
  if (!sent.ok) return sent;
  return sent.value.status === 200 ? { ok: true, value: undefined } : refusal(sent.value);
}
