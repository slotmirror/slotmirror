import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  browserCommand,
  macosKeychain,
  secretTool,
  StoreDamaged,
  LockFailed,
  StoreBlocked,
  StoreFailed,
  StoreUnavailable,
  type ProcessResult,
  type ProcessRunner,
} from "../src/login/index.ts";
import { loginStore } from "../src/login/index.ts";
import { configDir } from "../src/node/config-dir.ts";
import { CREDENTIALS_FILE, fileStore } from "../src/node/file-store.ts";
import { fileLock, takeOver } from "../src/node/lock.ts";
import { loopbackListener } from "../src/node/loopback.ts";
import { runProcess } from "../src/node/process-runner.ts";
import { memoryStore } from "./fake-oauth.ts";

const SECRET = '{"accessToken":"sm_oat_secret-value","refreshToken":"sm_ort_secret"}';
const ORIGIN = "https://sync.example.com";
const newLogin = {
  url: ORIGIN,
  clientId: "smc_cli",
  accessToken: "sm_oat_new",
  refreshToken: "sm_ort_new",
  expiresAt: "2026-12-14T11:00:00.000Z",
};

let dir = "";
beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), "slotmirror-cli-")), "slotmirror");
});
afterEach(async () => {
  await rm(join(dir, ".."), { recursive: true, force: true });
});

/** A runner that records each call and answers from a list. */
function fakeRunner(answers: ProcessResult[]) {
  const calls: { command: string; args: readonly string[]; input: string | undefined }[] = [];
  const run: ProcessRunner = (command, args, options) => {
    calls.push({ command, args, input: options.input });
    return Promise.resolve(answers.shift() ?? { kind: "exited", code: 0, stdout: "", stderr: "" });
  };
  return { run, calls };
}

const exited = (code: number, stdout = "", stderr = ""): ProcessResult => ({
  kind: "exited",
  code,
  stdout,
  stderr,
});

describe("the credentials file", () => {
  it.skipIf(process.platform === "win32")(
    "is readable only by the user: folder 0700, file 0600, also in a folder that existed",
    async () => {
      await mkdir(dir, { mode: 0o755 });
      await chmod(dir, 0o755);
      const store = fileStore(dir);
      await store.set(ORIGIN, SECRET);
      expect((await stat(dir)).mode & 0o777).toBe(0o700);
      expect((await stat(join(dir, CREDENTIALS_FILE))).mode & 0o777).toBe(0o600);
    },
  );

  it("keeps values per key, replaces the file in one step and removes it when empty", async () => {
    const store = fileStore(dir);
    expect(await store.get(ORIGIN)).toBeUndefined();
    await store.set(ORIGIN, SECRET);
    await store.set("default", ORIGIN);
    expect(await store.get(ORIGIN)).toBe(SECRET);
    expect(await readdir(dir)).toEqual([CREDENTIALS_FILE]);
    expect(await store.delete(ORIGIN)).toBe(true);
    expect(await store.delete(ORIGIN)).toBe(false);
    expect(await store.delete("default")).toBe(true);
    expect(await readdir(dir)).toEqual([]);
  });

  it("does not stop a sign-in to the keychain when it is damaged", async () => {
    await fileStore(dir).set(ORIGIN, SECRET);
    await writeFile(join(dir, CREDENTIALS_FILE), "{broken");
    const keychain = memoryStore("the test keychain");
    const store = loginStore(keychain.store, fileStore(dir));
    await store.write(newLogin, { insecure: false, makeDefault: true });
    expect(await store.read(ORIGIN)).toEqual({ login: newLogin, insecure: false });
    expect(await readFile(join(dir, CREDENTIALS_FILE), "utf8")).toBe("{broken");
    expect(keychain.values.get("default")).toBe(ORIGIN);
  });

  it("keeps the new keychain copy and names the leftover when the file cannot be changed", async () => {
    const keychain = memoryStore("the test keychain");
    const failing = memoryStore("the test file");
    failing.store.delete = () => Promise.reject(new StoreFailed("Could not read the test file"));
    const store = loginStore(keychain.store, failing.store);
    expect(await store.write(newLogin, { insecure: false, makeDefault: true })).toEqual({
      leftover: "Could not read the test file",
    });
    expect(keychain.values.get(ORIGIN)).toContain("sm_oat_new");
    expect(keychain.values.get("default")).toBe(ORIGIN);
  });

  it("writes nothing to it when the old keychain copy cannot be removed", async () => {
    const keychain = memoryStore("the test keychain");
    keychain.store.delete = () => Promise.reject(new StoreFailed("the keychain is locked"));
    const store = loginStore(keychain.store, fileStore(dir));
    await expect(store.write(newLogin, { insecure: true, makeDefault: true })).rejects.toThrow(
      "the keychain is locked",
    );
    expect(await fileStore(dir).get(ORIGIN)).toBeUndefined();
  });

  it("loses no change when several processes change it at once", async () => {
    const keys = Array.from({ length: 8 }, (_, index) => `https://sync${index}.example.com`);
    await Promise.all(keys.map((key) => fileStore(dir).set(key, SECRET)));
    const entries = JSON.parse(await readFile(join(dir, CREDENTIALS_FILE), "utf8")) as {
      entries: Record<string, string>;
    };
    expect(Object.keys(entries.entries).sort()).toEqual(keys.sort());
    expect(await readdir(dir)).toEqual([CREDENTIALS_FILE]);
  });

  it("refuses a damaged file instead of overwriting it", async () => {
    await fileStore(dir).set(ORIGIN, SECRET);
    await writeFile(join(dir, CREDENTIALS_FILE), "{broken");
    await expect(fileStore(dir).set("default", ORIGIN)).rejects.toThrow(StoreFailed);
  });
});

describe("the config folder", () => {
  it("follows XDG_CONFIG_HOME and APPDATA, and ignores a relative path", () => {
    expect(configDir({ XDG_CONFIG_HOME: "/x" }, "linux", "/home/u")).toBe("/x/slotmirror");
    expect(configDir({ XDG_CONFIG_HOME: "rel" }, "darwin", "/Users/u")).toBe(
      "/Users/u/.config/slotmirror",
    );
    expect(configDir({}, "linux", "/home/u")).toBe("/home/u/.config/slotmirror");
    expect(configDir({ APPDATA: "C:\\Users\\u\\AppData\\Roaming" }, "win32", "C:\\Users\\u")).toBe(
      "C:\\Users\\u\\AppData\\Roaming\\slotmirror",
    );
    expect(configDir({ APPDATA: "rel" }, "win32", "C:\\Users\\u")).toBe(
      "C:\\Users\\u\\AppData\\Roaming\\slotmirror",
    );
  });
});

describe("the refresh lock", () => {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** Writes a lock file as another process would leave it. */
  async function leaveLock(pid: number, ageMs: number, owner = "someone-else") {
    let path = "";
    await fileLock(dir).withLock(ORIGIN, async () => {
      path = join(dir, (await readdir(dir))[0] ?? "");
    });
    await writeFile(path, owner === "" ? "" : `${pid} ${owner}`);
    const then = new Date(Date.now() - ageMs);
    await utimes(path, then, then);
    return path;
  }

  it("runs the tasks of one key one after the other, and leaves no file", async () => {
    const lock = fileLock(dir);
    const order: string[] = [];
    let release = () => {};
    const first = lock.withLock(ORIGIN, async () => {
      order.push("first starts");
      await new Promise<void>((resolve) => (release = resolve));
      order.push("first ends");
    });
    await wait(20);
    const second = lock.withLock(ORIGIN, async () => {
      order.push("second starts");
    });
    await wait(250);
    expect(order).toEqual(["first starts"]);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["first starts", "first ends", "second starts"]);
    expect(await readdir(dir)).toEqual([]);
  });

  it("names the folder and the way out when it cannot create its lock file", async () => {
    // A folder below a regular file cannot be created, whoever runs the test.
    const blocker = join(dir, "..", "not-a-folder");
    await writeFile(blocker, "");
    const error = await fileLock(join(blocker, "slotmirror"))
      .withLock(ORIGIN, () => Promise.resolve())
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LockFailed);
    expect((error as Error).message).toContain("Could not create");
    expect((error as Error).message).toContain("lock file");
    expect((error as Error).message).toContain("XDG_CONFIG_HOME");
  });

  it("waits for a holder that still runs, however old its lock", async () => {
    const path = await leaveLock(4242, 60_000);
    const lock = fileLock(dir, { runs: (pid) => pid === 4242 });
    let ran = false;
    const waiting = lock.withLock(ORIGIN, async () => {
      ran = true;
    });
    await wait(400);
    expect(ran).toBe(false);
    await rm(path);
    await waiting;
    expect(ran).toBe(true);
  });

  it("waits on a lock file that its creator is still writing", async () => {
    const path = await leaveLock(4242, 0, "");
    const lock = fileLock(dir, { runs: () => false });
    let ran = false;
    const waiting = lock.withLock(ORIGIN, async () => {
      ran = true;
    });
    await wait(400);
    expect(ran).toBe(false);
    await rm(path);
    await waiting;
    expect(ran).toBe(true);
  });

  it("takes over the lock of a holder that no longer runs", async () => {
    await leaveLock(4242, 0);
    const lock = fileLock(dir, { runs: () => false });
    expect(await lock.withLock(ORIGIN, async () => "ran")).toBe("ran");
  });

  it("takes over a lock older than the limit, and an empty one left by a crash", async () => {
    await leaveLock(process.pid, 5000);
    const lock = fileLock(dir, { maxHoldMs: 1000 });
    expect(await lock.withLock(ORIGIN, async () => "old")).toBe("old");
    await leaveLock(process.pid, 60_000, "");
    expect(await lock.withLock(ORIGIN, async () => "empty")).toBe("empty");
  });

  it("does not remove the lock of another process when it releases", async () => {
    const lock = fileLock(dir);
    let path = "";
    await lock.withLock(ORIGIN, async () => {
      path = join(dir, (await readdir(dir))[0] ?? "");
      // Another process took the lock over meanwhile.
      await writeFile(path, `4242 someone-else`);
    });
    expect(await readFile(path, "utf8")).toBe("4242 someone-else");
  });

  it("takes over only the lock that it judged gone, and only one waiter at a time", async () => {
    await mkdir(dir, { recursive: true });
    const lockFile = join(dir, "refresh-test.lock");
    const gone = { pid: 4242, owner: "dead", ageMs: 0 };
    const always = () => true;

    // Another waiter took the dead lock over first and holds a new one now.
    await writeFile(lockFile, "777 alive");
    await takeOver(lockFile, gone, always);
    expect(await readFile(lockFile, "utf8")).toBe("777 alive");

    // Another waiter is taking the lock over right now.
    await writeFile(lockFile, "4242 dead");
    await writeFile(`${lockFile}.takeover`, "");
    expect(await takeOver(lockFile, gone, always)).toBe(false);
    expect((await readdir(dir)).sort()).toEqual([
      "refresh-test.lock",
      "refresh-test.lock.takeover",
    ]);

    await rm(`${lockFile}.takeover`);
    expect(await takeOver(lockFile, gone, always)).toBe(true);
    expect(await readdir(dir)).toEqual([]);
  });

  it("lets one of several waiters take over a dead lock at a time", async () => {
    await leaveLock(4242, 0);
    const lock = fileLock(dir, { runs: (pid) => pid !== 4242 });
    let running = 0;
    let most = 0;
    const task = async () => {
      running += 1;
      most = Math.max(most, running);
      await wait(150);
      running -= 1;
    };
    await Promise.all(Array.from({ length: 6 }, () => lock.withLock(ORIGIN, task)));
    expect(most).toBe(1);
    expect(await readdir(dir)).toEqual([]);
  });
});

describe("the macOS keychain", () => {
  it("passes the value on stdin, never in the arguments", async () => {
    const encoded = Buffer.from(SECRET).toString("base64");
    const { run, calls } = fakeRunner([exited(0), exited(0, `${encoded}\n`)]);
    await macosKeychain(run).set(ORIGIN, SECRET);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.command).toBe("/usr/bin/security");
    expect(calls[0]?.args).toEqual(["-i"]);
    expect(calls[0]?.input).toBe(
      `add-generic-password -U -s "slotmirror" -a "${ORIGIN}" -l "slotmirror" -w "${encoded}"\n`,
    );
    expect(calls.map((call) => call.args.join(" ")).join(" ")).not.toContain("sm_oat_secret-value");
    expect(calls.map((call) => call.args.join(" ")).join(" ")).not.toContain(encoded);
  });

  it("reads and decodes a value, and knows exit 44 as not found", async () => {
    const encoded = Buffer.from(SECRET).toString("base64");
    const { run, calls } = fakeRunner([exited(0, `${encoded}\n`), exited(44)]);
    const keychain = macosKeychain(run);
    expect(await keychain.get(ORIGIN)).toBe(SECRET);
    expect(await keychain.get(ORIGIN)).toBeUndefined();
    expect(calls[0]?.args).toEqual([
      "find-generic-password",
      "-s",
      "slotmirror",
      "-a",
      ORIGIN,
      "-w",
    ]);
  });

  it("reports a value that is not base64 as a damaged store", async () => {
    const store = macosKeychain(fakeRunner([exited(0, "%%% not base64")]).run);
    await expect(store.get(ORIGIN)).rejects.toThrow(StoreDamaged);
  });

  it("fails a write that exits non-zero with the message, and reads nothing back", async () => {
    const calls: string[] = [];
    const run: ProcessRunner = (_command, args) => {
      calls.push(args.join(" "));
      if (calls.length > 1) throw new Error("unexpected read-back");
      return Promise.resolve(exited(1, "", "security: SecKeychainItemCreateFromContent: denied"));
    };
    await expect(macosKeychain(run).set(ORIGIN, SECRET)).rejects.toThrow(
      "could not store the sign-in: security: SecKeychainItemCreateFromContent: denied",
    );
    expect(calls).toEqual(["-i"]);
  });

  it("fails a value over the line limit before any call", async () => {
    const long = fakeRunner([]);
    await expect(macosKeychain(long.run).set(ORIGIN, "x".repeat(3100))).rejects.toThrow(
      "more than 4095 bytes",
    );
    expect(long.calls).toEqual([]);
  });

  it("reads a locked keychain as blocked on get, set and delete, never as missing", async () => {
    const message = "security: SecKeychainSearchCopyNext: User interaction is not allowed.";
    const store = macosKeychain(
      fakeRunner([exited(36, "", message), exited(0, "", message), exited(128, "", "")]).run,
    );
    await expect(store.get(ORIGIN)).rejects.toThrow(StoreBlocked);
    await expect(store.set(ORIGIN, SECRET)).rejects.toThrow(StoreBlocked);
    await expect(store.delete(ORIGIN)).rejects.toThrow(
      "use --insecure-storage or set SLOTMIRROR_TOKEN",
    );
  });

  it("maps exit 36 alone, without a message, to blocked", async () => {
    const store = macosKeychain(fakeRunner([exited(36)]).run);
    await expect(store.get(ORIGIN)).rejects.toThrow(StoreBlocked);
  });

  it("does not claim a lock for a refused access", async () => {
    const store = macosKeychain(fakeRunner([exited(128)]).run);
    await expect(store.get(ORIGIN)).rejects.toThrow(
      "could not be unlocked, or the access was refused or canceled",
    );
  });

  it("accepts an exit-0 set only if the read-back equals the value", async () => {
    const encoded = Buffer.from(SECRET).toString("base64");
    for (const stderr of ["", "localized warning"]) {
      const ok = fakeRunner([exited(0, "", stderr), exited(0, `${encoded}\n`)]);
      await macosKeychain(ok.run).set(ORIGIN, SECRET);
      expect(ok.calls[1]?.args).toEqual([
        "find-generic-password",
        "-s",
        "slotmirror",
        "-a",
        ORIGIN,
        "-w",
      ]);
    }
    const silent = fakeRunner([
      exited(0),
      exited(44, "", "The specified item could not be found."),
    ]);
    await expect(macosKeychain(silent.run).set(ORIGIN, SECRET)).rejects.toThrow(
      "the macOS keychain did not store the sign-in",
    );
    const stale = fakeRunner([exited(0), exited(0, `${Buffer.from("old").toString("base64")}\n`)]);
    await expect(macosKeychain(stale.run).set(ORIGIN, SECRET)).rejects.toThrow(
      "did not store the sign-in",
    );
    const refused = fakeRunner([exited(0), exited(36)]);
    await expect(macosKeychain(refused.run).set(ORIGIN, SECRET)).rejects.toThrow(StoreBlocked);
  });

  it("reports the timeout of the read-back, not a message of the write", async () => {
    const store = macosKeychain(fakeRunner([exited(0, "", "a warning"), { kind: "timeout" }]).run);
    await expect(store.set(ORIGIN, SECRET)).rejects.toThrow(
      "the macOS keychain did not answer within 20 s.",
    );
  });

  it("keeps any other failure a failure, not a lock", async () => {
    const store = macosKeychain(fakeRunner([exited(1, "", "security: boom")]).run);
    const error = await store.get(ORIGIN).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StoreFailed);
    expect(error).not.toBeInstanceOf(StoreBlocked);
  });

  it("refuses a key that could break out of the quoted command", async () => {
    const { run, calls } = fakeRunner([]);
    await expect(macosKeychain(run).set('x" -w "y', SECRET)).rejects.toThrow(StoreFailed);
    expect(calls).toEqual([]);
  });
});

describe("secret-tool", () => {
  it("passes the value on stdin and looks it up by service and origin", async () => {
    const encoded = Buffer.from(SECRET).toString("base64");
    const { run, calls } = fakeRunner([exited(0), exited(0, encoded), exited(1)]);
    const store = secretTool(run);
    await store.set(ORIGIN, SECRET);
    expect(calls[0]).toEqual({
      command: "secret-tool",
      args: ["store", "--label=slotmirror", "service", "slotmirror", "account", ORIGIN],
      input: encoded,
    });
    expect(await store.get(ORIGIN)).toBe(SECRET);
    expect(await store.get(ORIGIN)).toBeUndefined();
  });

  it("treats only exit 1 with no output as a missing sign-in", async () => {
    const { run } = fakeRunner([
      exited(1),
      exited(0),
      exited(1, "", "Cannot autolaunch D-Bus without X11 $DISPLAY"),
      exited(2),
      exited(-1, "", "spawn failed: EACCES"),
    ]);
    const store = secretTool(run);
    expect(await store.get(ORIGIN)).toBeUndefined();
    await expect(store.get(ORIGIN)).rejects.toThrow("Cannot autolaunch D-Bus");
    await expect(store.get(ORIGIN)).rejects.toThrow(StoreFailed);
    await expect(store.get(ORIGIN)).rejects.toThrow("spawn failed");
  });

  it("reads a miss through GLib warnings on stderr, and fails on any other message", async () => {
    const warning = "(secret-tool:4242): libsecret-WARNING **: 10:00:00.000: some noise\n";
    const { run } = fakeRunner([
      exited(1, "", warning),
      exited(0),
      exited(1, "", `${warning}secret-tool: The name is not activatable\n`),
      exited(1, "", "something unknown\n"),
    ]);
    const store = secretTool(run);
    expect(await store.get(ORIGIN)).toBeUndefined();
    await expect(store.get(ORIGIN)).rejects.toThrow("The name is not activatable");
    await expect(store.get(ORIGIN)).rejects.toThrow(StoreFailed);
  });

  it("reports a value that is not base64 as a damaged store, and still deletes it", async () => {
    const { run, calls } = fakeRunner([
      exited(0, "%%% not base64"),
      exited(0, "%%% not base64"),
      exited(0),
    ]);
    const store = secretTool(run);
    await expect(store.get(ORIGIN)).rejects.toThrow(StoreDamaged);
    expect(await store.delete(ORIGIN)).toBe(true);
    expect(calls.map((call) => call.args[0])).toEqual(["lookup", "lookup", "clear"]);
  });

  it("deletes after a lookup: no item is false without a clear, a hit needs a clear with exit 0", async () => {
    const encoded = Buffer.from(SECRET).toString("base64");
    const { run, calls } = fakeRunner([
      exited(1),
      exited(0),
      exited(0, encoded),
      exited(0),
      exited(0, encoded),
      exited(1),
      exited(0, encoded),
      exited(1, "", "secret-tool: Cannot autolaunch D-Bus without X11 $DISPLAY\n"),
    ]);
    const store = secretTool(run);
    expect(await store.delete(ORIGIN)).toBe(false);
    // A miss runs one more call, `search`, to tell a missing item from a locked one.
    expect(calls.map((call) => call.args[0])).toEqual(["lookup", "search"]);
    expect(await store.delete(ORIGIN)).toBe(true);
    // A silent exit 1 of `clear` after a hit is a locked item that stays: no "not signed in".
    await expect(store.delete(ORIGIN)).rejects.toThrow(StoreFailed);
    await expect(store.delete(ORIGIN)).rejects.toThrow("Cannot autolaunch D-Bus");
  });

  const LABEL = "[1234]\nlabel = slotmirror\ncreated = 2026-12-15 10:00:00\n";

  it("tells a locked item from a miss by `search --all`, without --unlock and without argv secrets", async () => {
    const { run, calls } = fakeRunner([exited(1), exited(0, LABEL), exited(1), exited(0)]);
    const store = secretTool(run);
    const error = await store.get(ORIGIN).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StoreBlocked);
    expect((error as Error).message).toContain("locked");
    expect((error as Error).message).toContain("--insecure-storage");
    expect((error as Error).message).toContain("SLOTMIRROR_TOKEN");
    expect(await store.get(ORIGIN)).toBeUndefined();
    expect(calls.map((call) => call.args[0])).toEqual(["lookup", "search", "lookup", "search"]);
    expect(calls[1]?.args).toEqual(["search", "--all", "service", "slotmirror", "account", ORIGIN]);
  });

  it("does not pass on what search prints, and fails on a search that fails", async () => {
    const leaked = "[1234]\nlabel = slotmirror\nsecret = c2VjcmV0LXRva2Vu\n";
    const { run } = fakeRunner([
      exited(1),
      exited(0, leaked),
      exited(1),
      exited(1, "", "secret-tool: Cannot autolaunch D-Bus\n"),
    ]);
    const store = secretTool(run);
    const blocked = await store.get(ORIGIN).catch((caught: unknown) => caught);
    expect(blocked).toBeInstanceOf(StoreBlocked);
    expect(String((blocked as Error).message)).not.toContain("c2VjcmV0");
    await expect(store.get(ORIGIN)).rejects.toThrow(StoreFailed);
  });

  it("blocks a delete of a locked item, and does not clear it", async () => {
    const { run, calls } = fakeRunner([exited(1), exited(0, LABEL)]);
    await expect(secretTool(run).delete(ORIGIN)).rejects.toThrow(StoreBlocked);
    expect(calls.map((call) => call.args[0])).toEqual(["lookup", "search"]);
  });

  it("counts a domainless GLib warning as noise, and a message line as no noise", async () => {
    const domainless = "\n** (secret-tool:4242): WARNING **: 10:00:00.000: noise\n";
    const message = "(secret-tool:4242): libsecret-Message **: 10:00:00.000: not noise\n";
    const { run } = fakeRunner([exited(1, "", domainless), exited(0), exited(1, "", message)]);
    const store = secretTool(run);
    expect(await store.get(ORIGIN)).toBeUndefined();
    await expect(store.get(ORIGIN)).rejects.toThrow(StoreFailed);
  });

  it("does not read a -CRITICAL line as noise next to a miss", async () => {
    const critical = "(secret-tool:4242): libsecret-CRITICAL **: 10:00:00.000: unlock failed\n";
    const { run } = fakeRunner([exited(1, "", critical)]);
    await expect(secretTool(run).get(ORIGIN)).rejects.toThrow(StoreFailed);
  });

  it("is unavailable without secret-tool, and fails on a timeout", async () => {
    await expect(secretTool(fakeRunner([{ kind: "missing" }]).run).get(ORIGIN)).rejects.toThrow(
      StoreUnavailable,
    );
    await expect(secretTool(fakeRunner([{ kind: "timeout" }]).run).get(ORIGIN)).rejects.toThrow(
      "did not answer within 20 s",
    );
  });
});

describe("the process runner", () => {
  it("passes stdin to the program, and kills it at the timeout", async () => {
    const echo = await runProcess(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], {
      input: "on stdin",
      timeoutMs: 10_000,
    });
    expect(echo).toEqual({ kind: "exited", code: 0, stdout: "on stdin", stderr: "" });
    const hang = await runProcess(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      timeoutMs: 200,
    });
    expect(hang).toEqual({ kind: "timeout" });
    expect(await runProcess("slotmirror-no-such-program", [], { timeoutMs: 1000 })).toEqual({
      kind: "missing",
    });
  });
});

describe("the browser command", () => {
  it("names one program per platform and passes the URL as its only argument", () => {
    const url = "https://sync.example.com/oauth/authorize?state=a&x=$(id)";
    expect(browserCommand("darwin", url)).toEqual({ command: "open", args: [url] });
    expect(browserCommand("linux", url)).toEqual({ command: "xdg-open", args: [url] });
    expect(browserCommand("win32", url)).toEqual({
      command: "rundll32",
      args: ["url.dll,FileProtocolHandler", url],
    });
    expect(browserCommand("aix", url)).toBeUndefined();
  });
});

describe("the loopback listener", () => {
  function get(port: number, path: string) {
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const sent = request({ host: "127.0.0.1", port, path }, (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk: string) => (body += chunk));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      });
      sent.on("error", reject);
      sent.end();
    });
  }

  it("listens on 127.0.0.1, answers the callback path and nothing else", async () => {
    const seen: string[] = [];
    const server = await loopbackListener().listen("/callback", (query) => {
      seen.push(query.toString());
      return { status: 200, page: "<p>ok</p>" };
    });
    try {
      expect(server.port).toBeGreaterThan(0);
      expect(await get(server.port, "/favicon.ico")).toEqual({ status: 404, body: "Not found\n" });
      expect(await get(server.port, "/callback?code=c&state=s")).toEqual({
        status: 200,
        body: "<p>ok</p>",
      });
      expect(seen).toEqual(["code=c&state=s"]);
    } finally {
      await server.close();
    }
    await expect(get(server.port, "/callback")).rejects.toThrow();
  });

  it("answers 400 to a request target that is no path, and keeps waiting", async () => {
    const seen: string[] = [];
    const server = await loopbackListener().listen("/callback", (query) => {
      seen.push(query.toString());
      return { status: 200, page: "<p>ok</p>" };
    });
    try {
      const raw = await new Promise<string>((resolve, reject) => {
        const socket = connect(server.port, "127.0.0.1", () => {
          socket.write("GET http://a:b/callback HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        });
        let text = "";
        socket.setEncoding("utf8");
        socket.on("data", (chunk: string) => (text += chunk));
        socket.on("close", () => resolve(text));
        socket.on("error", reject);
      });
      expect(raw).toMatch(/^HTTP\/1\.1 400 /);
      expect(await get(server.port, "/callback?code=c&state=s")).toMatchObject({ status: 200 });
      expect(seen).toEqual(["code=c&state=s"]);
    } finally {
      await server.close();
    }
  });
});
