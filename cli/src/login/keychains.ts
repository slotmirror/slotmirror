import {
  StoreDamaged,
  StoreFailed,
  StoreUnavailable,
  type ProcessResult,
  type ProcessRunner,
  type SecretStore,
} from "./ports.ts";

/**
 * The system keychains, through their own command line tools: `/usr/bin/security` on macOS and
 * `secret-tool` (libsecret) on Linux; the Windows Credential Manager is in
 * `windows-credential-manager.ts`. A secret never stands in an argument list, which every user
 * of the machine can read; it goes over standard input. Values are stored base64-encoded, so that
 * no quote or line break of a value can end a command line.
 */

export const SERVICE = "slotmirror";

/** A keychain call waits this long, enough for an unlock prompt, then gives up. */
export const KEYCHAIN_TIMEOUT_MS = 20_000;

/**
 * `security -i` reads lines of at most 4095 bytes (go-keyring, keyring_darwin.go). A longer
 * line would be cut and store a broken value.
 */
const SECURITY_LINE_LIMIT = 4095;
const SECURITY = "/usr/bin/security";
/** `security` exits with 44 (errSecItemNotFound) for a key without a value. */
const NOT_FOUND = 44;

/** Keys are origins or "default": letters, digits and the characters of an origin. */
const KEY_TEXT = /^[A-Za-z0-9:/.[\]-]{1,200}$/;

export function checkKey(key: string): void {
  if (!KEY_TEXT.test(key)) throw new StoreFailed(`"${key}" cannot be a key of the keychain.`);
}

export const encode = (value: string): string => {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** `strict` refuses bytes that are not UTF-8, such as an entry that another program wrote. */
export function decode(store: string, key: string, text: string, strict = false): string {
  try {
    const binary = atob(text.trim());
    return new TextDecoder("utf-8", { fatal: strict, ignoreBOM: false }).decode(
      Uint8Array.from(binary, (char) => char.charCodeAt(0)),
    );
  } catch {
    const address = key === "default" ? "URL" : key;
    throw new StoreDamaged(
      `The sign-in under "${key}" in ${store} is damaged. Run \`slotmirror login --url ${address}\` again.`,
    );
  }
}

export function failure(store: string, action: string, result: ProcessResult): StoreFailed {
  if (result.kind === "timeout") {
    return new StoreFailed(`${store} did not answer within ${KEYCHAIN_TIMEOUT_MS / 1000} s.`);
  }
  // The tool's own message names the cause, such as a locked keychain. It holds no value.
  const detail = result.kind === "exited" ? result.stderr.trim().split("\n")[0] : "";
  return new StoreFailed(`${store} could not ${action}${detail ? `: ${detail}` : "."}`);
}

/** The macOS login keychain. `service` is a parameter only for the opt-in integration test. */
export function macosKeychain(run: ProcessRunner, service = SERVICE): SecretStore {
  const name = "the macOS keychain";
  const call = async (args: readonly string[], input?: string) => {
    const result = await run(SECURITY, args, {
      timeoutMs: KEYCHAIN_TIMEOUT_MS,
      ...(input === undefined ? {} : { input }),
    });
    if (result.kind === "missing") throw new StoreUnavailable(`${SECURITY} is missing.`);
    return result;
  };
  return {
    name,
    async get(key) {
      checkKey(key);
      const result = await call(["find-generic-password", "-s", service, "-a", key, "-w"]);
      if (result.kind === "exited" && result.code === 0) {
        return decode(name, key, result.stdout);
      }
      if (result.kind === "exited" && result.code === NOT_FOUND) return undefined;
      throw failure(name, "read the sign-in", result);
    },
    async set(key, value) {
      checkKey(key);
      // -U replaces an existing item in one step. The command goes over stdin (`-i`), so that
      // the value is not in the argument list of the process.
      const line = `add-generic-password -U -s "${service}" -a "${key}" -l "${service}" -w "${encode(value)}"\n`;
      if (new TextEncoder().encode(line).length > SECURITY_LINE_LIMIT) {
        throw new StoreFailed(
          `The sign-in is too long for ${name} (more than ${SECURITY_LINE_LIMIT} bytes).`,
        );
      }
      const result = await call(["-i"], line);
      // In `-i` mode a failed command can leave the exit code at 0; its message is on stderr.
      if (result.kind === "exited" && result.code === 0 && result.stderr.trim() === "") return;
      throw failure(name, "store the sign-in", result);
    },
    async delete(key) {
      checkKey(key);
      const result = await call(["delete-generic-password", "-s", service, "-a", key]);
      if (result.kind === "exited" && result.code === 0) return true;
      if (result.kind === "exited" && result.code === NOT_FOUND) return false;
      throw failure(name, "delete the sign-in", result);
    },
  };
}

/** The Secret Service of a Linux desktop (GNOME Keyring, KWallet), through `secret-tool`. */
export function secretTool(run: ProcessRunner, service = SERVICE): SecretStore {
  const name = "the Secret Service (secret-tool)";
  const call = async (args: readonly string[], input?: string) => {
    const result = await run("secret-tool", args, {
      timeoutMs: KEYCHAIN_TIMEOUT_MS,
      ...(input === undefined ? {} : { input }),
    });
    if (result.kind === "missing") throw new StoreUnavailable("secret-tool is not installed.");
    return result;
  };
  const attributes = (key: string) => ["service", service, "account", key];
  return {
    name,
    async get(key) {
      checkKey(key);
      const result = await call(["lookup", ...attributes(key)]);
      if (result.kind === "exited" && result.code === 0 && result.stdout.trim() !== "") {
        return decode(name, key, result.stdout);
      }
      // Assumption: secret-tool documents no exit code for a missing item. In libsecret's
      // `lookup`, a missing item exits with 1 and prints nothing at all. Any message on stderr
      // (a D-Bus error, a locked collection) or another exit code is a failure of the store, not
      // a missing sign-in.
      if (
        result.kind === "exited" &&
        result.code === 1 &&
        result.stdout.trim() === "" &&
        result.stderr.trim() === ""
      ) {
        return undefined;
      }
      throw failure(name, "read the sign-in", result);
    },
    async set(key, value) {
      checkKey(key);
      // `store` reads the secret from stdin and replaces an item with the same attributes.
      const result = await call(["store", `--label=${service}`, ...attributes(key)], encode(value));
      if (result.kind === "exited" && result.code === 0) return;
      throw failure(name, "store the sign-in", result);
    },
    async delete(key) {
      checkKey(key);
      // A damaged value is still there, and `clear` removes it.
      const known = await this.get(key).then(
        (value) => value !== undefined,
        (error: unknown) => {
          if (error instanceof StoreDamaged) return true;
          throw error;
        },
      );
      const result = await call(["clear", ...attributes(key)]);
      if (result.kind === "exited" && result.code === 0) return known;
      throw failure(name, "delete the sign-in", result);
    },
  };
}
