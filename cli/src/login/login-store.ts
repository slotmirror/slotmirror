import { isTokenText } from "../client/index.ts";
import {
  StoreBlocked,
  StoreDamaged,
  StoreFailed,
  StoreUnavailable,
  type SecretStore,
} from "./ports.ts";

/**
 * The sign-ins of `slotmirror login`: one JSON value per deployment, under the deployment's origin.
 * The key "default" holds the origin of the last sign-in, for a command without SLOTMIRROR_URL.
 *
 * A sign-in lives in the system keychain. Only `login --insecure-storage` puts it in the file
 * instead; a read finds it there and the caller warns about it each time. A read looks in the
 * keychain first and in the file second, so a keychain copy shadows a file copy. A sign-in is in
 * one store only: a write deletes the same key from the other store, so that an old copy cannot
 * hide the new one.
 *
 * A keychain that cannot be used is skipped, not failed (`StoreUnavailable`). Only a
 * `StoreBlocked` keychain (PowerShell in constrained language mode, an SSH session without a
 * Windows credential set) is reported with `keychainSkipped`, because it exists and may still hold
 * a sign-in that this call could not see or remove. A missing program (`secret-tool`) or a system
 * without any keychain (`keychainName` undefined) is never "skipped": a keychain that never worked
 * holds no sign-in.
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
  /**
   * True if an insecure write could not clear the keychain: an old keychain copy may remain and
   * shadow the file in a session where the keychain works.
   */
  keychainSkipped?: true;
}

export interface Lookup {
  found: Found | undefined;
  /** True if the keychain could not be read, so that `found` may miss a keychain sign-in. */
  keychainSkipped: boolean;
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
  /** Like `read`, and says if the keychain was skipped. */
  lookup(origin: string): Promise<Lookup>;
  /**
   * Stores the sign-in. If the new copy is stored but an old copy in the other store cannot be
   * removed, the result names that leftover: the new sign-in is valid and the caller warns.
   */
  write(
    login: StoredLogin,
    options: { insecure: boolean; makeDefault: boolean },
  ): Promise<WriteResult>;
  /**
   * Deletes the sign-in from both stores, and the default if it named this origin. If the
   * keychain was skipped, a sign-in there stays.
   */
  delete(origin: string): Promise<{ deleted: boolean; keychainSkipped: boolean }>;
  defaultOrigin(): Promise<{ origin: string | undefined; keychainSkipped: boolean }>;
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

interface Quiet<T> {
  value: T;
  /** True if the store threw `StoreBlocked`; `value` is then the empty answer. */
  skipped: boolean;
}

/** A keychain that is not usable counts as empty, and the result says so. */
async function quiet<T>(call: () => Promise<T>, empty: T): Promise<Quiet<T>> {
  try {
    return { value: await call(), skipped: false };
  } catch (error) {
    if (error instanceof StoreUnavailable) {
      return { value: empty, skipped: error instanceof StoreBlocked };
    }
    throw error;
  }
}

const quietGet = (store: SecretStore, key: string) =>
  quiet<string | undefined>(() => store.get(key), undefined);

const quietDelete = (store: SecretStore, key: string) => quiet(() => store.delete(key), false);

/** `keychain` is undefined on a system without a supported keychain. */
export function loginStore(keychain: SecretStore | undefined, file: SecretStore): LoginStore {
  async function lookup(origin: string): Promise<Lookup> {
    const secure = keychain ? await quietGet(keychain, origin) : undefined;
    if (secure?.value !== undefined) {
      return {
        found: { login: parse(origin, secure.value), insecure: false },
        keychainSkipped: false,
      };
    }
    const keychainSkipped = secure?.skipped === true;
    const insecure = await file.get(origin);
    if (insecure !== undefined) {
      return { found: { login: parse(origin, insecure), insecure: true }, keychainSkipped };
    }
    return { found: undefined, keychainSkipped };
  }

  return {
    keychainName: keychain?.name,
    fileName: file.name,
    lookup,
    async read(origin) {
      return (await lookup(origin)).found;
    },
    async write(login, { insecure, makeDefault }) {
      const target = insecure ? file : keychain;
      if (!target) {
        throw new StoreUnavailable("This system has no keychain that slotmirror can use.");
      }
      if (insecure) {
        // A read prefers the keychain, so an old keychain copy would shadow the file. It goes
        // first, so that a failure leaves no new copy behind. If the keychain cannot be used
        // now, the copy stays and shadows the file again in a session where it works.
        let skipped = false;
        if (keychain) {
          skipped = (await quietDelete(keychain, login.url)).skipped;
          // A keychain that was unusable a moment ago is not asked again.
          if (makeDefault && !skipped) skipped = (await quietDelete(keychain, DEFAULT_KEY)).skipped;
        }
        await file.set(login.url, serialize(login));
        if (makeDefault) await file.set(DEFAULT_KEY, login.url);
        return skipped ? { keychainSkipped: true } : {};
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
      const fromKeychain = keychain
        ? await quietDelete(keychain, origin)
        : { value: false, skipped: false };
      const fromFile = await file.delete(origin);
      let keychainSkipped = fromKeychain.skipped;
      for (const store of [keychain, file]) {
        if (!store) continue;
        // A default value that cannot be read names no origin; it goes with the sign-in.
        const named = await quietGet(store, DEFAULT_KEY).catch((error: unknown) => {
          if (error instanceof StoreDamaged) return { value: origin, skipped: false };
          throw error;
        });
        if (store === keychain && named.skipped) keychainSkipped = true;
        if (named.value === origin) {
          const removed = await quietDelete(store, DEFAULT_KEY);
          if (store === keychain && removed.skipped) keychainSkipped = true;
        }
      }
      return { deleted: fromKeychain.value || fromFile, keychainSkipped };
    },
    async defaultOrigin() {
      const secure = keychain ? await quietGet(keychain, DEFAULT_KEY) : undefined;
      return {
        origin: secure?.value ?? (await file.get(DEFAULT_KEY)),
        keychainSkipped: secure?.skipped === true,
      };
    },
  };
}
