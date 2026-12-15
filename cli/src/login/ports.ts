/**
 * The ports of `slotmirror login`: everything that needs the operating system. The sign-in logic
 * uses web APIs only, so that tests run it with fakes; the Node adapters are in `cli/src/node/`.
 */

/** A store of text values under a key: the system keychain or the credentials file. */
export interface SecretStore {
  /** For messages: "the macOS keychain", "the credentials file ~/.config/...". */
  readonly name: string;
  /** The value, or undefined if the key has none. Throws `StoreUnavailable` without a store. */
  get(key: string): Promise<string | undefined>;
  /** Replaces the value in one step: a reader sees the old or the new value, never a mix. */
  set(key: string, value: string): Promise<void>;
  /** True if a value was deleted. */
  delete(key: string): Promise<boolean>;
}

/** The store does not exist on this machine, for example `secret-tool` is not installed. */
export class StoreUnavailable extends Error {}

/**
 * The keychain exists on this machine, but this session cannot use it (constrained PowerShell, an
 * SSH logon without a credential set). It may hold a sign-in that this session cannot see.
 */
export class StoreBlocked extends StoreUnavailable {}

/** A failed call of a store. The message names the store and the cause, never the value. */
export class StoreFailed extends Error {}

/** A store whose content cannot be parsed. A sign-in to another store does not fail on it. */
export class StoreDamaged extends StoreFailed {}

/**
 * The lock file of the CLI's folder cannot be created or read. The folder, not the store, is the
 * problem: `--insecure-storage` needs the same folder and does not help.
 */
export class LockFailed extends StoreFailed {}

/** A lock that other `slotmirror` processes on this machine see. */
export interface Lock {
  /** Runs `task` while no other process holds the lock of `key`. */
  withLock<T>(key: string, task: () => Promise<T>): Promise<T>;
}

/** What the loopback listener sends to the browser for one request. */
export interface CallbackAnswer {
  status: number;
  /** A short HTML page. */
  page: string;
}

export interface CallbackListener {
  /**
   * Listens on 127.0.0.1 on a free port. Each GET of `path` goes to `onCallback`, whose answer
   * goes to the browser; any other request gets 404.
   */
  listen(
    path: string,
    onCallback: (query: URLSearchParams) => CallbackAnswer,
  ): Promise<{ port: number; close(): Promise<void> }>;
}

/** Opens a URL in the user's browser. False if no browser could be started. */
export type BrowserOpener = (url: string) => Promise<boolean>;

/** The outcome of a child process that ran to its end, or why it did not. */
export type ProcessResult =
  | { kind: "exited"; code: number; stdout: string; stderr: string }
  | { kind: "missing" }
  | { kind: "timeout" };

/**
 * Runs a program without a shell. `input` goes to its standard input, so that a secret never
 * stands in the argument list, which other users of the machine can read.
 */
export type ProcessRunner = (
  command: string,
  args: readonly string[],
  options: { input?: string; timeoutMs: number },
) => Promise<ProcessResult>;
