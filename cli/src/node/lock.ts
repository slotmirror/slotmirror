import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { LockFailed, type Lock } from "../login/index.ts";
import { whileBusy } from "./windows-busy.ts";

/**
 * A lock file per key in the CLI's folder, created with O_EXCL: of two processes, one creates
 * it. The file names the holder: its process ID and a random owner token.
 *
 * A waiter takes a lock over only if its holder no longer runs, or if the lock is older than
 * `MAX_HOLD_MS`. Age alone is no proof: a holder that the system suspended, such as on a sleeping
 * laptop, wakes up with its refresh still in flight. The age limit covers a process ID that the
 * system gave to another process.
 */

/** Far longer than a refresh can take: two calls of 15 s and keychain calls of 20 s each. */
export const MAX_HOLD_MS = 10 * 60_000;
/** A takeover or a lock creation lasts milliseconds; older, its process died during it. */
const GUARD_STALE_MS = 10_000;
const POLL_MS = 100;

const lockName = (key: string) =>
  `lock-${createHash("sha256").update(key).digest("hex").slice(0, 16)}.lock`;

/**
 * The lock guards the refresh token, which a server may accept only once: two commands that
 * refresh the same sign-in at the same time would lose it. A sign-in in the keychain refreshes the
 * same way, so a keychain needs the lock too, and the folder must be writable.
 */
const lockProblem = (what: string, cause: unknown) =>
  new LockFailed(
    `${what}: ${(cause as Error).message}. slotmirror keeps a lock file in this folder, so that ` +
      "two commands never refresh one sign-in at the same time. Make the folder writable, or " +
      "set XDG_CONFIG_HOME (APPDATA on Windows) to a folder that is.",
  );

const code = (error: unknown) => (error as { code?: unknown }).code;

/** True if a process with this ID runs. EPERM: it runs, as another user. */
export function processRuns(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return code(error) === "EPERM";
  }
}

export interface LockOptions {
  maxHoldMs?: number;
  runs?: (pid: number) => boolean;
}

interface Holder {
  pid: number;
  owner: string;
  ageMs: number;
}

/** One read of the holder that a lock file names, or undefined if there is no such file. */
async function readHolder(path: string): Promise<Holder | undefined> {
  try {
    const [text, info] = await Promise.all([readFile(path, "utf8"), stat(path)]);
    const [pid, owner] = text.split(" ");
    return { pid: Number(pid), owner: owner ?? "", ageMs: Date.now() - info.mtimeMs };
  } catch (error) {
    if (code(error) === "ENOENT") return undefined;
    throw error;
  }
}

async function holderOf(path: string): Promise<Holder | undefined> {
  try {
    return await whileBusy(() => readHolder(path));
  } catch (error) {
    throw lockProblem(`Could not read ${path}`, error);
  }
}

/** Creates a lock file that names this process and `owner`. Fails with EEXIST if there is one. */
async function create(path: string, owner: string): Promise<void> {
  const handle = await whileBusy(() => open(path, "wx", 0o600));
  try {
    await handle.writeFile(`${process.pid} ${owner}`, "utf8");
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  } finally {
    await handle.close();
  }
}

/**
 * Removes a lock file if `matches` accepts its holder, and tells if it did. Each attempt reads the
 * holder again: while Windows refuses the removal, the file can go and another process can create
 * its own.
 */
async function removeIf(path: string, matches: (holder: Holder) => boolean): Promise<boolean> {
  try {
    return await whileBusy(async () => {
      const holder = await readHolder(path);
      if (!holder || !matches(holder)) return false;
      await rm(path, { force: true });
      return true;
    });
  } catch (error) {
    throw lockProblem(`Could not remove ${path}`, error);
  }
}

/**
 * Removes a lock whose holder is gone. Two waiters can find the same lock, and the first may
 * already hold a new one when the second acts. So a takeover runs under a guard file, and checks
 * under it that the lock file still names the holder that the waiter judged gone.
 */
/** True if the lock file of `gone` is removed. */
export async function takeOver(
  path: string,
  gone: Holder,
  isGone: (holder: Holder) => boolean,
): Promise<boolean> {
  const guard = `${path}.takeover`;
  const owner = randomUUID();
  try {
    await create(guard, owner);
  } catch {
    await removeIf(guard, (holder) => holder.ageMs > GUARD_STALE_MS);
    return false;
  }
  try {
    return await removeIf(path, (holder) => holder.owner === gone.owner && isGone(holder));
  } finally {
    await removeIf(guard, (holder) => holder.owner === owner);
  }
}

export function fileLock(dir: string, options: LockOptions = {}): Lock {
  const maxHoldMs = options.maxHoldMs ?? MAX_HOLD_MS;
  const runs = options.runs ?? processRuns;
  // A file without an owner is one that its creator has not written yet, or never will.
  const isGone = (holder: Holder) =>
    holder.owner === ""
      ? holder.ageMs > GUARD_STALE_MS
      : !(Number.isInteger(holder.pid) && holder.pid > 0) ||
        !runs(holder.pid) ||
        holder.ageMs > maxHoldMs;
  return {
    async withLock(key, task) {
      const path = join(dir, lockName(key));
      const owner = randomUUID();
      try {
        await mkdir(dir, { recursive: true, mode: 0o700 });
      } catch (error) {
        throw lockProblem(`Could not create ${dir}`, error);
      }
      for (;;) {
        try {
          await create(path, owner);
          // A process that stalled between create and write may find its file taken over.
          if ((await holderOf(path))?.owner === owner) break;
          continue;
        } catch (error) {
          if (code(error) !== "EEXIST") {
            throw lockProblem(`Could not create ${path}`, error);
          }
        }
        const holder = await holderOf(path);
        const removed = holder && isGone(holder) && (await takeOver(path, holder, isGone));
        if (!removed) await sleep(POLL_MS);
      }
      try {
        return await task();
      } finally {
        // Only its own file: after a takeover, the file belongs to another process.
        await removeIf(path, (holder) => holder.owner === owner).catch(() => {});
      }
    },
  };
}
