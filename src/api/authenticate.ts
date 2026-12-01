import { authenticateToken } from "../api-tokens";
import { authenticateAccessToken, isAccessToken, oauthIssuer } from "../mcp-oauth";
import type { SignedInUser } from "../users";

/**
 * A bearer credential that a request showed:
 * - "api_token": a personal API token (`sm_pat_...`), `id` is its row ID;
 * - "oauth_grant": an OAuth access token (`sm_oat_...`), `id` is the ID of its grant.
 * Every credential expires. `scopes` are the words of its stored scope.
 */
export interface Credential {
  kind: "api_token" | "oauth_grant";
  id: string;
  scopes: readonly string[];
  /** ISO 8601 UTC. For an access token, the end of its grant, not of the token itself. */
  expiresAt: string;
}

export interface Authenticated {
  user: SignedInUser;
  credential: Credential;
}

/**
 * The user and credential of a request's `Authorization: Bearer` header, or null. One function
 * for every API: MCP now, REST later. It reads only that header, never a cookie, so the user
 * comes only from the credential. The token and grant checks stay in `src/api-tokens.ts` and
 * `src/mcp-oauth.ts`.
 */
export async function authenticate(
  request: Request,
  env: Env,
  now = Date.now(),
): Promise<Authenticated | null> {
  const authorization = request.headers.get("authorization") ?? undefined;
  const bearer = /^bearer +(\S+)$/i.exec(authorization ?? "")?.[1];
  if (bearer && isAccessToken(bearer)) {
    const found = await authenticateAccessToken(env, bearer, oauthIssuer(env, request.url), now);
    if (!found) return null;
    const { scope, grantId, expiresAt, ...user } = found;
    return withCredential(user, "oauth_grant", grantId, scope, expiresAt);
  }
  const found = await authenticateToken(env, authorization, now);
  if (!found) return null;
  const { scope, tokenId, expiresAt, ...user } = found;
  return withCredential(user, "api_token", tokenId, scope, expiresAt);
}

function withCredential(
  user: SignedInUser,
  kind: Credential["kind"],
  id: string,
  scope: string,
  expiresAt: string,
): Authenticated | null {
  // Stored times are ISO strings. One that does not parse cannot be checked, so it counts as
  // expired, as it does in the permission check.
  const expires = Date.parse(expiresAt);
  if (!Number.isFinite(expires)) return null;
  return {
    user,
    credential: {
      kind,
      id,
      scopes: scope.split(" ").filter((word) => word.length > 0),
      expiresAt: new Date(expires).toISOString(),
    },
  };
}
