import { mkdtemp, readdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LockFailed, StoreFailed } from "../src/login/index.ts";
import { CREDENTIALS_FILE, fileStore } from "../src/node/file-store.ts";
import { fileLock, takeOver } from "../src/node/lock.ts";

/** The calls that refuse, each with a code and how often. `end` is the end of the path. */
interface Refusal {
  call: string;
  end: string;
  code: string;
  times: number;
  /** What another process does while the call is refused. */
  meanwhile?: () => Promise<void>;
}
const refusals: Refusal[] = [];

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  const refusing =
    <A extends unknown[], R>(call: string, run: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      const path = String(call === "rename" ? args[1] : args[0]);
      const refusal = refusals.find((r) => r.call === call && path.endsWith(r.end) && r.times > 0);
      if (!refusal) return run(...args);
      refusal.times -= 1;
      await refusal.meanwhile?.();
      throw Object.assign(new Error(`${refusal.code}: operation not permitted, ${call}`), {
        code: refusal.code,
      });
    };
  return {
    ...real,
    open: refusing("open", real.open),
    readFile: refusing(
      "readFile",
      real.readFile as (path: string, encoding: "utf8") => Promise<string>,
    ),
    rename: refusing("rename", real.rename),
    rm: refusing("rm", real.rm),
  };
});

const KEY = "https://sync.example.com";
const realPlatform = process.platform;
const setPlatform = (value: string) => Object.defineProperty(process, "platform", { value });

let root = "";
let dir = "";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "slotmirror-busy-"));
  dir = join(root, "slotmirror");
  setPlatform("win32");
});
afterEach(async () => {
  setPlatform(realPlatform);
  refusals.length = 0;
  await rm(root, { recursive: true, force: true });
});

const refuse = (call: string, end: string, code = "EPERM", times = 3) =>
  refusals.push({ call, end, code, times });
const spent = () => refusals.every((refusal) => refusal.times === 0);

describe("a file that Windows holds for a moment", () => {
  it.each(["EPERM", "EACCES", "EBUSY"])(
    "takes the lock after open refused with %s",
    async (code) => {
      refuse("open", ".lock", code);
      expect(await fileLock(dir).withLock(KEY, async () => "ran")).toBe("ran");
      expect(spent()).toBe(true);
    },
  );

  it("takes the lock after its read refused, and leaves no file behind", async () => {
    refuse("readFile", ".lock");
    refuse("rm", ".lock");
    expect(await fileLock(dir).withLock(KEY, async () => "ran")).toBe("ran");
    expect(spent()).toBe(true);
    expect(await readdir(dir)).toEqual([]);
  });

  it("takes over a dead lock after the removals refused", async () => {
    const path = join(root, "dead.lock");
    await writeFile(path, "4242 dead");
    refuse("rm", "dead.lock");
    refuse("rm", ".takeover");
    const gone = { pid: 4242, owner: "dead", ageMs: 0 };
    expect(await takeOver(path, gone, () => true)).toBe(true);
    expect(spent()).toBe(true);
    expect(await readdir(root)).toEqual([]);
  });

  it.each([
    ["a dead lock", "4242 dead", "777 alive"],
    ["an empty lock", "", ""],
  ])("keeps the new lock of another process that replaces %s", async (_name, before, after) => {
    const path = join(root, "dead.lock");
    await writeFile(path, before);
    const old = new Date(Date.now() - 60_000);
    await utimes(path, old, old);
    refuse("rm", "dead.lock", "EPERM", 1);
    refusals[0]!.meanwhile = () => writeFile(path, after);
    const gone = { pid: 4242, owner: before.split(" ")[1] ?? "", ageMs: 60_000 };
    expect(await takeOver(path, gone, (holder) => holder.ageMs > 10_000)).toBe(false);
    expect(await readFile(path, "utf8")).toBe(after);
    expect(await readdir(root)).toEqual(["dead.lock"]);
  });

  it("keeps the lock that another process took over during the release", async () => {
    let path = "";
    await fileLock(dir).withLock(KEY, async () => {
      path = join(dir, (await readdir(dir))[0] ?? "");
      refuse("rm", ".lock", "EPERM", 1);
      refusals[0]!.meanwhile = () => writeFile(path, "777 alive");
    });
    expect(await readFile(path, "utf8")).toBe("777 alive");
  });

  it("keeps the guard of another process, whether its own or a stale one is refused", async () => {
    const path = join(root, "dead.lock");
    const guard = `${path}.takeover`;
    const gone = { pid: 4242, owner: "dead", ageMs: 0 };
    const replaceGuard = () => writeFile(guard, "777 alive");

    await writeFile(path, "4242 dead");
    refuse("rm", ".takeover", "EPERM", 1);
    refusals[0]!.meanwhile = replaceGuard;
    expect(await takeOver(path, gone, () => true)).toBe(true);
    expect(await readFile(guard, "utf8")).toBe("777 alive");

    const old = new Date(Date.now() - 60_000);
    await utimes(guard, old, old);
    refusals[0]!.times = 1;
    expect(await takeOver(path, gone, () => true)).toBe(false);
    expect(spent()).toBe(true);
    expect(await readFile(guard, "utf8")).toBe("777 alive");
  });

  it("keeps a sign-in whose replacement or read refused", async () => {
    const store = fileStore(dir);
    await store.set(KEY, "old");
    refuse("rename", CREDENTIALS_FILE);
    refuse("readFile", CREDENTIALS_FILE);
    await store.set(KEY, "new");
    expect(spent()).toBe(true);
    expect(await store.get(KEY)).toBe("new");
    expect(await readdir(dir)).toEqual([CREDENTIALS_FILE]);
  });

  it("removes the last sign-in after the removal refused", async () => {
    const store = fileStore(dir);
    await store.set(KEY, "old");
    refuse("rm", CREDENTIALS_FILE);
    expect(await store.delete(KEY)).toBe(true);
    expect(await readdir(dir)).toEqual([]);
  });

  it("leaves no copy of the secrets when the replacement stays refused", async () => {
    const store = fileStore(dir);
    await store.set(KEY, "old");
    refuse("rename", CREDENTIALS_FILE, "EPERM", Number.POSITIVE_INFINITY);
    refuse("rm", ".tmp");
    await expect(store.set(KEY, "new")).rejects.toThrow(StoreFailed);
    expect(await readdir(dir)).toEqual([CREDENTIALS_FILE]);
    expect(await store.get(KEY)).toBe("old");
  });

  it("reports a refusal that stays, with the folder to repair", async () => {
    refuse("open", ".lock", "EPERM", Number.POSITIVE_INFINITY);
    const error = await fileLock(dir)
      .withLock(KEY, async () => "ran")
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LockFailed);
    expect((error as Error).message).toContain("Make the folder writable");
  });

  it("reports a refused write at once on other systems", async () => {
    setPlatform("linux");
    const store = fileStore(dir);
    await store.set(KEY, "old");
    refuse("rename", CREDENTIALS_FILE, "EPERM", 1);
    await expect(store.set(KEY, "new")).rejects.toThrow(StoreFailed);
    expect(JSON.parse(await readFile(join(dir, CREDENTIALS_FILE), "utf8")).entries).toEqual({
      [KEY]: "old",
    });
  });
});
