import { randomBytes } from "node:crypto";
import { chmod, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { StoreDamaged, StoreFailed, type Lock, type SecretStore } from "../login/index.ts";
import { fileLock } from "./lock.ts";
import { whileBusy } from "./windows-busy.ts";

/**
 * The credentials file of `login --insecure-storage`: plain JSON, readable only by the user
 * (folder 0700, file 0600). A write goes to a new file that replaces the old one with a rename, so
 * that a reader never sees half a file.
 */

export const CREDENTIALS_FILE = "credentials.json";

interface FileShape {
  version: 1;
  entries: Record<string, string>;
}

const isMissing = (error: unknown) => (error as { code?: unknown }).code === "ENOENT";

/**
 * All sign-ins share one file, and each refresh holds only the lock of its own deployment. So a
 * change of the file runs under a lock of its own; otherwise two changes lose one of them.
 */
export function fileStore(dir: string, lock: Lock = fileLock(dir)): SecretStore {
  const path = join(dir, CREDENTIALS_FILE);
  const change = <T>(task: () => Promise<T>) => lock.withLock(CREDENTIALS_FILE, task);

  async function load(): Promise<FileShape> {
    let text: string;
    try {
      text = await whileBusy(() => readFile(path, "utf8"));
    } catch (error) {
      if (isMissing(error)) return { version: 1, entries: {} };
      throw new StoreFailed(`Could not read ${path}: ${(error as Error).message}`);
    }
    try {
      const json = JSON.parse(text) as Partial<FileShape>;
      const entries = json.entries;
      if (typeof entries !== "object" || entries === null || Array.isArray(entries))
        throw new Error();
      for (const value of Object.values(entries)) if (typeof value !== "string") throw new Error();
      return { version: 1, entries: { ...entries } };
    } catch {
      throw new StoreDamaged(`${path} is damaged. Delete it and run \`slotmirror login\` again.`);
    }
  }

  async function save(shape: FileShape): Promise<void> {
    try {
      if (Object.keys(shape.entries).length === 0) {
        await whileBusy(() => rm(path, { force: true }));
        return;
      }
      await mkdir(dir, { recursive: true, mode: 0o700 });
      // mkdir keeps the mode of a folder that exists; the folder is the CLI's own.
      if (process.platform !== "win32") await chmod(dir, 0o700);
      const temporary = join(dir, `.${CREDENTIALS_FILE}.${randomBytes(6).toString("hex")}.tmp`);
      const handle = await open(temporary, "wx", 0o600);
      try {
        try {
          await handle.writeFile(`${JSON.stringify(shape, null, 2)}\n`, "utf8");
          await handle.sync();
        } finally {
          await handle.close();
        }
        await whileBusy(() => rename(temporary, path));
      } catch (error) {
        // The new file holds the secrets: it does not stay behind.
        await whileBusy(() => rm(temporary, { force: true })).catch(() => {});
        throw error;
      }
    } catch (error) {
      throw new StoreFailed(`Could not write ${path}: ${(error as Error).message}`);
    }
  }

  return {
    name: `the credentials file ${path}`,
    async get(key) {
      const shape = await load();
      return Object.hasOwn(shape.entries, key) ? shape.entries[key] : undefined;
    },
    set(key, value) {
      return change(async () => {
        const shape = await load();
        shape.entries[key] = value;
        await save(shape);
      });
    },
    delete(key) {
      return change(async () => {
        const shape = await load();
        if (!Object.hasOwn(shape.entries, key)) return false;
        delete shape.entries[key];
        await save(shape);
        return true;
      });
    },
  };
}
