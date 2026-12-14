import { isTokenText } from "../client/index.ts";
import { StoreDamaged, StoreFailed, StoreUnavailable, type SecretStore } from "./ports.ts";

/**
 * The sign-ins of `slotmirror login`: one JSON value per deployment, under the deployment's origin.
 * The key "default" holds the origin of the last sign-in, for a command without SLOTMIRROR_URL.
 *
 * A sign-in lives in the system keychain. Only `login --insecure-storage` puts it in the file
 * instead; a read finds it there and the caller warns about it each time. A sign-in is in one
 * store only: a write deletes the same key from the other store, so that an old copy cannot hide
 * the new one.
 */

export interface StoredLogin {
  /** The origin of the deployment, for example `https://sync.example.com`. */
  url: string;
  clientId: string;
  accessToken: string;
  refreshToken: string;
  /** ISO 8601 UTC: the end of the access token. */
  expiresAt: string;
}

export interface WriteResult {
  /** A message about an old copy that stays in the credentials file, if one does. */
  leftover?: string;
}

export const DEFAULT_KEY = "default";

export interface Found {
  login: StoredLogin;
  /** True if the sign-in came from the credentials file, not the keychain. */
  insecure: boolean;
}

export interface LoginStore {
  /** The keychain's name, or undefined if this machine has none that the CLI can use. */
  readonly keychainName: string | undefined;
  readonly fileName: string;
  read(origin: string): Promise<Found | undefined>;
  /**
   * Stores the sign-in. If the new copy is stored but an old copy in the other store cannot be
   * removed, the result names that leftover: the new sign-in is valid and the caller warns.
   */
  write(
    login: StoredLogin,
    options: { insecure: boolean; makeDefault: boolean },
  ): Promise<WriteResult>;
  /** Deletes the sign-in from both stores, and the default if it named this origin. */
  delete(origin: string): Promise<boolean>;
  defaultOrigin(): Promise<string | undefined>;
}

function parse(origin: string, value: string): StoredLogin {
  let json: unknown;
  try {
    json = JSON.parse(value);
  } catch {
    json = undefined;
  }
  const fields = (json ?? {}) as Record<string, unknown>;
  const { url, clientId, accessToken, refreshToken, expiresAt } = fields;
  if (
    url !== origin ||
    typeof clientId !== "string" ||
    typeof accessToken !== "string" ||
    !isTokenText(accessToken) ||
    typeof refreshToken !== "string" ||
    !isTokenText(refreshToken) ||
    typeof expiresAt !== "string" ||
    !Number.isFinite(Date.parse(expiresAt))
  ) {
    throw new StoreDamaged(
      `The stored sign-in for ${origin} is damaged. Run \`slotmirror login --url ${origin}\` again.`,
    );
  }
  return { url, clientId, accessToken, refreshToken, expiresAt };
}

const serialize = (login: StoredLogin): string =>
  JSON.stringify({
    url: login.url,
    clientId: login.clientId,
    accessToken: login.accessToken,
    refreshToken: login.refreshToken,
    expiresAt: login.expiresAt,
  });

/** A keychain that is not there counts as empty when reading. */
async function quietGet(store: SecretStore, key: string): Promise<string | undefined> {
  try {
    return await store.get(key);
  } catch (error) {
    if (error instanceof StoreUnavailable) return undefined;
    throw error;
  }
}

async function quietDelete(store: SecretStore | undefined, key: string): Promise<boolean> {
  if (!store) return false;
  try {
    return await store.delete(key);
  } catch (error) {
    if (error instanceof StoreUnavailable) return false;
    throw error;
  }
}

/** `keychain` is undefined on a system without a supported keychain (Windows today). */
export function loginStore(keychain: SecretStore | undefined, file: SecretStore): LoginStore {
  return {
    keychainName: keychain?.name,
    fileName: file.name,
    async read(origin) {
      const secure = keychain ? await quietGet(keychain, origin) : undefined;
      if (secure !== undefined) return { login: parse(origin, secure), insecure: false };
      const insecure = await file.get(origin);
      if (insecure !== undefined) return { login: parse(origin, insecure), insecure: true };
      return undefined;
    },
    async write(login, { insecure, makeDefault }) {
      const target = insecure ? file : keychain;
      if (!target) {
        throw new StoreUnavailable("This system has no keychain that slotmirror can use.");
      }
      if (insecure) {
        // An old copy in the keychain would shadow the file. It goes first, so that a failure
        // leaves no new copy behind.
        await quietDelete(keychain, login.url);
        if (makeDefault) await quietDelete(keychain, DEFAULT_KEY);
        await file.set(login.url, serialize(login));
        if (makeDefault) await file.set(DEFAULT_KEY, login.url);
        return {};
      }
      // An old copy in the file never shadows the keychain. So a file that is damaged or cannot
      // be changed does not fail a write that the keychain took: the new pair stays, and the
      // leftover is named.
      let leftover: string | undefined;
      const removeOld = async (key: string) => {
        try {
          await quietDelete(file, key);
        } catch (error) {
          if (error instanceof StoreDamaged) return;
          if (!(error instanceof StoreFailed)) throw error;
          leftover ??= error.message;
        }
      };
      await target.set(login.url, serialize(login));
      await removeOld(login.url);
      if (makeDefault) {
        await target.set(DEFAULT_KEY, login.url);
        await removeOld(DEFAULT_KEY);
      }
      return leftover === undefined ? {} : { leftover };
    },
    async delete(origin) {
      const fromKeychain = await quietDelete(keychain, origin);
      const fromFile = await file.delete(origin);
      for (const store of [keychain, file]) {
        if (!store) continue;
        // A default value that cannot be read names no origin; it goes with the sign-in.
        const named = await quietGet(store, DEFAULT_KEY).catch((error: unknown) => {
          if (error instanceof StoreDamaged) return origin;
          throw error;
        });
        if (named === origin) await quietDelete(store, DEFAULT_KEY);
      }
      return fromKeychain || fromFile;
    },
    async defaultOrigin() {
      const secure = keychain ? await quietGet(keychain, DEFAULT_KEY) : undefined;
      return secure ?? (await file.get(DEFAULT_KEY));
    },
  };
}
