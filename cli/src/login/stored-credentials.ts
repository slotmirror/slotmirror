import type { Fetch } from "../client/index.ts";
import { CredentialError, type Credentials } from "../credentials.ts";
import { EXIT, PROBLEM_EXIT } from "../exit-codes.ts";
import { plain } from "../table.ts";
import type { Found, LoginStore, Lookup, StoredLogin } from "./login-store.ts";
import { discover, refreshTokens, type OAuthFailure } from "./oauth.ts";
import { StoreFailed, StoreUnavailable, type Lock } from "./ports.ts";

/**
 * The token of a stored sign-in, refreshed when it is about to end. The server rotates refresh
 * tokens and ends the whole grant if an old one comes back after 30 s (src/mcp-oauth.ts
 * `refreshGrant`). So a refresh runs under a lock that every `slotmirror` process on the machine
 * respects, and reads the store again inside it: another process may have refreshed already.
 */

/** An access token with less than this left is refreshed before the call. */
export const REFRESH_MARGIN_MS = 60_000;

export interface StoredCredentialsDependencies {
  store: LoginStore;
  lock: Lock;
  fetch: Fetch;
  now(): number;
  /** A line for stderr. */
  warn(text: string): void;
}

const loginAgain = (origin: string) => `Run \`slotmirror login --url ${origin}\` again.`;

function storeError(error: unknown): never {
  if (error instanceof StoreFailed || error instanceof StoreUnavailable) {
    throw new CredentialError(error.message, EXIT.store);
  }
  throw error;
}

function oauthError(origin: string, failure: OAuthFailure): CredentialError {
  switch (failure.kind) {
    case "network":
      return new CredentialError(
        `Could not refresh the sign-in: no answer from ${origin}: ${failure.message}`,
        EXIT.network,
      );
    case "refused":
      return new CredentialError(
        `The sign-in to ${origin} ended or was revoked (${failure.error}). ${loginAgain(origin)}`,
        PROBLEM_EXIT.unauthorized,
      );
    case "unexpected":
      return new CredentialError(
        `Could not refresh the sign-in: ${origin} ${failure.detail} (HTTP ${failure.status}).`,
        EXIT.unexpected,
      );
  }
}

const fresh = (login: StoredLogin, now: number) =>
  Date.parse(login.expiresAt) - now > REFRESH_MARGIN_MS;

const credentials = (login: StoredLogin): Credentials => ({
  url: login.url,
  token: login.accessToken,
  source: "login",
});

/** The function that `credentialsInOrder` calls when the environment holds no token. */
export function storedLoginCredentials(
  deps: StoredCredentialsDependencies,
): (origin: string | undefined) => Promise<Credentials> {
  const lookup = async (origin: string): Promise<Lookup> => {
    try {
      return await deps.store.lookup(origin);
    } catch (error) {
      return storeError(error);
    }
  };
  const read = async (origin: string): Promise<Found | undefined> => (await lookup(origin)).found;
  const nothing = (keychainSkipped: boolean): Credentials =>
    keychainSkipped ? { keychainSkipped: true } : {};

  async function refresh(found: Found): Promise<StoredLogin> {
    const { login } = found;
    const metadata = await discover(deps.fetch, login.url);
    if (!metadata.ok) throw oauthError(login.url, metadata.failure);
    const renewed = await refreshTokens(
      deps.fetch,
      metadata.value,
      { clientId: login.clientId, refreshToken: login.refreshToken },
      deps.now,
    );
    if (!renewed.ok) {
      // A process that took over this lock as stale may have rotated the token meanwhile. Its
      // new pair is in the store; the one this process sent is spent.
      const again = await read(login.url);
      if (
        again &&
        again.login.refreshToken !== login.refreshToken &&
        fresh(again.login, deps.now())
      ) {
        return again.login;
      }
      throw oauthError(login.url, renewed.failure);
    }
    const next: StoredLogin = {
      ...login,
      accessToken: renewed.value.accessToken,
      refreshToken: renewed.value.refreshToken,
      expiresAt: new Date(renewed.value.expiresAt).toISOString(),
    };
    try {
      const { leftover } = await deps.store.write(next, {
        insecure: found.insecure,
        makeDefault: false,
      });
      if (leftover !== undefined) {
        deps.warn(`warning: an old copy of the sign-in for ${login.url} stays: ${plain(leftover)}`);
      }
    } catch (error) {
      // The old refresh token is spent; without the new one the user must sign in again.
      if (error instanceof StoreFailed || error instanceof StoreUnavailable) {
        throw new CredentialError(
          `Could not store the refreshed sign-in: ${error.message} ${loginAgain(login.url)}`,
          EXIT.store,
        );
      }
      throw error;
    }
    return next;
  }

  return async (origin) => {
    let key = origin;
    let skipped = false;
    if (key === undefined) {
      try {
        ({ origin: key, keychainSkipped: skipped } = await deps.store.defaultOrigin());
      } catch (error) {
        return storeError(error);
      }
    }
    if (key === undefined) return nothing(skipped);
    const { found, keychainSkipped } = await lookup(key);
    if (!found) return nothing(skipped || keychainSkipped);
    if (found.insecure) {
      deps.warn(
        `warning: the sign-in for ${key} is stored unencrypted in ${deps.store.fileName} ` +
          "(login --insecure-storage).",
      );
    }
    if (fresh(found.login, deps.now())) return credentials(found.login);
    const login = await deps.lock
      .withLock(key, async () => {
        const current = await read(key);
        if (!current) {
          throw new CredentialError(
            `The sign-in for ${key} was removed.`,
            PROBLEM_EXIT.unauthorized,
          );
        }
        return fresh(current.login, deps.now()) ? current.login : refresh(current);
      })
      .catch(storeError);
    return credentials(login);
  };
}
