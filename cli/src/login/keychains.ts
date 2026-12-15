import {
  StoreBlocked,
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

/**
 * A keychain that this session cannot use without a prompt (SSH, launchd) or whose prompt was
 * dismissed. `security` exits with the low byte of the OSStatus: 36 for errSecInteractionNotAllowed
 * (-25308, https://developer.apple.com/documentation/security/errsecinteractionnotallowed) and 128
 * for errSecUserCanceled (-128, https://developer.apple.com/documentation/security/errsecusercanceled).
 * The values come from the Security headers and are not measured: a GitHub macOS runner with a GUI
 * session never returned them, its `find-generic-password` on a locked keychain waits for the
 * unlock prompt and times out. In `-i` mode the exit code may stay 0, so the English message on
 * stderr counts as an extra; Apple localizes it, so no other path relies on it. Anything else is a
 * failure, never a lock.
 */
const LOCKED_CODES = new Set([36, 128]);
const LOCKED_MESSAGE = /User interaction is not allowed|User canceled the operation/i;

const isLocked = (result: ProcessResult): boolean =>
  result.kind === "exited" && (LOCKED_CODES.has(result.code) || LOCKED_MESSAGE.test(result.stderr));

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

/**
 * A GLib warning line of `secret-tool`: `(secret-tool:123): libsecret-WARNING **: ...`, or
 * `** (secret-tool:123): WARNING **: ...` without a log domain (`g_log_writer_format_fields` in
 * GLib). A `-CRITICAL` line is no noise: it can stand next to a swallowed failure, such as an
 * unlock that did not happen. No `Message` branch: GLib puts the `(program:pid): ` prefix only on
 * ERROR, WARNING, CRITICAL and DEBUG lines (`g_log_msg_prefix` in `glib-init.c`), so a message
 * never matches this form.
 */
const GLIB_WARNING = /^(?:\*\* )?\(secret-tool:\d+\): (?:\S+-)?WARNING \*\*: /;

export function failure(store: string, action: string, result: ProcessResult): StoreFailed {
  if (result.kind === "timeout") {
    return new StoreFailed(`${store} did not answer within ${KEYCHAIN_TIMEOUT_MS / 1000} s.`);
  }
  // The tool's own message names the cause, such as a locked keychain. It holds no value.
  // GLib warnings of `secret-tool` are noise and come first now and then; the cause follows.
  const detail =
    result.kind === "exited"
      ? (result.stderr
          .split("\n")
          .map((line) => line.trim())
          .find((line) => line !== "" && !GLIB_WARNING.test(line)) ?? "")
      : "";
  return new StoreFailed(`${store} could not ${action}${detail ? `: ${detail}` : "."}`);
}

/** The macOS default keychain, the login keychain of a normal session. `service` is a parameter only for the integration test. */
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
  const lockedError = (outcome: string) =>
    new StoreBlocked(
      `${name} could not be unlocked, or the access was refused or canceled, so the sign-in cannot ${outcome}. ` +
        "Unlock it in Keychain Access, use --insecure-storage or set SLOTMIRROR_TOKEN.",
    );
  return {
    name,
    async get(key) {
      checkKey(key);
      const result = await call(["find-generic-password", "-s", service, "-a", key, "-w"]);
      if (result.kind === "exited" && result.code === 0) {
        return decode(name, key, result.stdout);
      }
      if (result.kind === "exited" && result.code === NOT_FOUND) return undefined;
      throw isLocked(result) ? lockedError("be read") : failure(name, "read the sign-in", result);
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
      // A failed command of `-i` does not reach the exit code: a GitHub macOS runner measured exit 0
      // with empty stdout and stderr for an `add-generic-password` into a keychain that does not
      // exist. So only a read-back shows that the value is stored. A non-zero exit is a failure
      // at once and needs no read-back.
      if (isLocked(result)) throw lockedError("be stored");
      if (!(result.kind === "exited" && result.code === 0)) {
        throw failure(name, "store the sign-in", result);
      }
      const check = await call(["find-generic-password", "-s", service, "-a", key, "-w"]);
      if (check.kind === "exited" && check.code === 0 && check.stdout.trim() === encode(value)) {
        return;
      }
      if (isLocked(check)) throw lockedError("be stored");
      if (check.kind === "timeout") throw failure(name, "read the sign-in back", check);
      throw new StoreFailed(`${name} did not store the sign-in.`);
    },
    async delete(key) {
      checkKey(key);
      const result = await call(["delete-generic-password", "-s", service, "-a", key]);
      if (result.kind === "exited" && result.code === 0) return true;
      if (result.kind === "exited" && result.code === NOT_FOUND) return false;
      throw isLocked(result)
        ? lockedError("be removed")
        : failure(name, "delete the sign-in", result);
    },
  };
}

/**
 * `secret-tool lookup` and `secret-tool clear` exit with 1 and print nothing on stdout when no item
 * matches (`tool/secret-tool.c` in libsecret: `lookup` returns 1 for a NULL value, `clear` for a
 * FALSE result without an error). An error of the tool exits with 1 as well, with a message on
 * stderr. So the exit code cannot tell them apart; stderr can: a miss prints nothing, or only GLib
 * warnings of the form `(secret-tool:123): ...`. Any other line on stderr is an error. This fails
 * closed: an unknown message is a failure of the store, never a missing sign-in.
 */

function isMiss(result: ProcessResult): boolean {
  return (
    result.kind === "exited" &&
    result.code === 1 &&
    result.stdout.trim() === "" &&
    result.stderr
      .split("\n")
      .map((line) => line.trim())
      .every((line) => line === "" || GLIB_WARNING.test(line))
  );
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
  /**
   * `lookup` exits 1 without a message for a missing item and for a locked one that it cannot
   * unlock (no prompter, or a dismissed prompt). `search --all` without `--unlock` lists locked
   * items too: each item prints a `[id]` line and its label on stdout (`on_retrieve_secret` in
   * `secret-tool.c`), and its attributes on stderr. A locked item has no secret to print. Only the
   * presence of the `[id]` line is read; stdout is never passed on, because an item that was
   * unlocked in the meantime would print its secret there.
   */
  const lockedItem = async (key: string): Promise<boolean> => {
    const result = await call(["search", "--all", ...attributes(key)]);
    if (result.kind === "exited" && result.code === 0) return /^\[[^\]\n]+\]$/m.test(result.stdout);
    throw failure(name, "read the sign-in", result);
  };
  return {
    name,
    async get(key) {
      checkKey(key);
      const result = await call(["lookup", ...attributes(key)]);
      if (result.kind === "exited" && result.code === 0 && result.stdout.trim() !== "") {
        return decode(name, key, result.stdout);
      }
      if (isMiss(result)) {
        if (!(await lockedItem(key))) return undefined;
        throw new StoreBlocked(
          `${name} is locked and this session cannot unlock it, so the sign-in cannot be read. ` +
            "Unlock it in a desktop session, use --insecure-storage or set SLOTMIRROR_TOKEN.",
        );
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
      // `clear` removes only unlocked items and asks for no unlock: for an item in a locked
      // collection it exits 1 without a message, like a miss (libsecret `on_delete_searched`).
      // `lookup` unlocks (`on_lookup_searched`). So a lookup decides if the item exists, and a
      // `clear` after a hit must exit 0. A damaged value is still there, and `clear` removes it.
      const known = await this.get(key).then(
        (value) => value !== undefined,
        (error: unknown) => {
          if (error instanceof StoreDamaged) return true;
          throw error;
        },
      );
      if (!known) return false;
      const result = await call(["clear", ...attributes(key)]);
      if (result.kind === "exited" && result.code === 0) return true;
      throw failure(name, "delete the sign-in", result);
    },
  };
}
