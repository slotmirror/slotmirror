import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * On Windows, a file that another process deletes, replaces or scans at this moment refuses every
 * call with one of these codes, for milliseconds. The same codes also report a missing permission,
 * which stays.
 */
const BUSY_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
/** Longer than such a moment, and short enough to wait before a missing permission is reported. */
const BUSY_LIMIT_MS = 2000;
const RETRY_MS = 20;

/**
 * Runs a file operation, and on Windows runs it again while the file is busy. After
 * `BUSY_LIMIT_MS` the last error is thrown. The operation must change nothing when it fails.
 */
export async function whileBusy<T>(operation: () => Promise<T>): Promise<T> {
  const deadline = performance.now() + BUSY_LIMIT_MS;
  for (;;) {
    try {
      return await operation();
    } catch (error) {
      const busy =
        process.platform === "win32" && BUSY_CODES.has(String((error as { code?: unknown }).code));
      if (!busy || performance.now() >= deadline) throw error;
    }
    await sleep(RETRY_MS);
  }
}
