import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  macosKeychain,
  StoreBlocked,
  StoreFailed,
  type ProcessResult,
  type ProcessRunner,
} from "../src/login/index.ts";
import { runProcess } from "../src/node/process-runner.ts";

const ORIGIN = "https://sync.example.com";
const SECRET = '{"accessToken":"sm_oat_secret-value","refreshToken":"sm_ort_secret"}';
const SECURITY = "/usr/bin/security";
const PASSWORD = "ci-keychain-password";

// Runs `/usr/bin/security` against a real macOS keychain. The store always uses the default
// keychain, so the test creates a throwaway keychain in RUNNER_TEMP, makes it the default for the
// user and puts the old default back at the end. That changes the keychain settings of the user
// that runs it: it runs only on a GitHub Actions runner (`CI`, `GITHUB_ACTIONS`, `RUNNER_TEMP`), and only when
// SLOTMIRROR_MACOS_KEYCHAIN_TEST is set, which the CI job `cli-macos-keychain` does. Locally it is
// skipped and never touches a login keychain.
const enabled =
  process.platform === "darwin" &&
  Boolean(process.env["SLOTMIRROR_MACOS_KEYCHAIN_TEST"]) &&
  Boolean(process.env["CI"]) &&
  process.env["GITHUB_ACTIONS"] === "true" &&
  Boolean(process.env["RUNNER_TEMP"]);

const exited = (result: ProcessResult): { code: number; stdout: string; stderr: string } => {
  if (result.kind !== "exited") throw new Error(`security did not exit: ${result.kind}`);
  return result;
};

/** Runs a setup command and throws on a non-zero exit, so that a broken setup is not a pass. */
async function security(...args: string[]): Promise<string> {
  const result = exited(await runProcess(SECURITY, args, { timeoutMs: 20_000 }));
  if (result.code !== 0) {
    throw new Error(`security ${args[0]} exited with ${result.code}: ${result.stderr}`);
  }
  return result.stdout;
}

const quoted = (text: string): string[] =>
  [...text.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? "");

describe.skipIf(!enabled)("the real macOS keychain through security", () => {
  let dir = "";
  let keychain = "";
  let previousDefault: string[] = [];
  let previousList: string[] = [];

  beforeAll(async () => {
    const root = process.env["RUNNER_TEMP"] ?? tmpdir();
    dir = await mkdtemp(join(root, "slotmirror-keychain-"));
    keychain = join(dir, "slotmirror-test.keychain-db");
    // Only a keychain under the runner's temp directory may become the default.
    if (!keychain.startsWith(`${root}/`)) throw new Error(`${keychain} is not under ${root}`);
    previousDefault = quoted(await security("default-keychain", "-d", "user"));
    previousList = quoted(await security("list-keychains", "-d", "user"));
    await security("create-keychain", "-p", PASSWORD, keychain);
    // No timeout and no lock on sleep: only the test locks this keychain.
    await security("set-keychain-settings", keychain);
    await security("unlock-keychain", "-p", PASSWORD, keychain);
    await security("default-keychain", "-d", "user", "-s", keychain);
    await security("list-keychains", "-d", "user", "-s", keychain, ...previousList);
  }, 60_000);

  afterAll(async () => {
    if (keychain === "") return;
    try {
      if (previousDefault.length > 0) {
        await security("default-keychain", "-d", "user", "-s", ...previousDefault);
      }
      await security("list-keychains", "-d", "user", "-s", ...previousList);
    } finally {
      try {
        await security("delete-keychain", keychain);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  }, 60_000);

  const recording = () => {
    const calls: { command: string; args: readonly string[] }[] = [];
    const run: ProcessRunner = (command, args, options) => {
      calls.push({ command, args });
      return runProcess(command, args, options);
    };
    return { run, calls };
  };

  const outcome = (call: () => Promise<unknown>) =>
    call().then(
      (value) => ({ value, error: undefined as unknown }),
      (error: unknown) => ({ value: undefined as unknown, error }),
    );

  it("answers a miss with exit 44 for find and delete", async () => {
    const service = `slotmirror-test-${process.pid}-${Date.now()}`;
    const find = await runProcess(
      SECURITY,
      ["find-generic-password", "-s", service, "-a", ORIGIN, "-w"],
      { timeoutMs: 20_000 },
    );
    const remove = await runProcess(
      SECURITY,
      ["delete-generic-password", "-s", service, "-a", ORIGIN],
      { timeoutMs: 20_000 },
    );
    console.log(`security find-generic-password miss: ${JSON.stringify(find)}`);
    console.log(`security delete-generic-password miss: ${JSON.stringify(remove)}`);
    expect(find).toMatchObject({ kind: "exited", code: 44, stdout: "" });
    expect(remove).toMatchObject({ kind: "exited", code: 44 });
  });

  it("stores, replaces, reads and deletes a value, and the value never stands in argv", async () => {
    const service = `slotmirror-test-${process.pid}-${Date.now()}`;
    const { run, calls } = recording();
    const store = macosKeychain(run, service);
    // 2000 characters, 500 of them two bytes long: 2500 bytes, 3336 characters in base64.
    const long = `${"a".repeat(1500)}${"ü".repeat(500)}`;
    expect(long).toHaveLength(2000);
    const started = Date.now();
    try {
      expect(await store.get(ORIGIN)).toBeUndefined();
      await store.set(ORIGIN, SECRET);
      expect(await store.get(ORIGIN)).toBe(SECRET);
      await store.set(ORIGIN, long);
      expect(await store.get(ORIGIN)).toBe(long);
    } finally {
      expect(await store.delete(ORIGIN)).toBe(true);
    }
    expect(await store.get(ORIGIN)).toBeUndefined();
    expect(await store.delete(ORIGIN)).toBe(false);
    console.log(`macOS keychain round trip: ${Date.now() - started} ms for ${calls.length} calls`);
    // The values go over stdin. None of them, in plain text or base64, stands in an argument list.
    const forbidden = [SECRET, long].flatMap((value) => [
      value,
      Buffer.from(value).toString("base64"),
    ]);
    const argv = calls.map((call) => call.args.join(" "));
    for (const line of argv) for (const text of forbidden) expect(line).not.toContain(text);
    expect(calls.filter((call) => call.args[0] === "-i")).toHaveLength(2);
    expect(calls.every((call) => call.command === SECURITY)).toBe(true);
  });

  it("refuses a value over the line limit of `security -i` and stores nothing", async () => {
    const service = `slotmirror-test-${process.pid}-${Date.now()}`;
    const store = macosKeychain(runProcess, service);
    await expect(store.set(ORIGIN, "ü".repeat(2000))).rejects.toThrow(StoreFailed);
    expect(await store.get(ORIGIN)).toBeUndefined();
  });

  // Whether `security -i` passes a command failure on in its exit code. The failures cannot
  // prompt: the keychain file does not exist. The result is logged; the store reads a set that
  // leaves a message on stderr back (see `macosKeychain`), so it does not depend on the answer.
  it("measures the exit code of `security -i` for a failed command", async () => {
    const missing = join(dir, "missing.keychain-db");
    const lines = [
      `add-generic-password -s "slotmirror-test-x" -a "y" -w "z" "${missing}"\n`,
      `find-generic-password -s "slotmirror-test-x" -a "y" -w "${missing}"\n`,
    ];
    for (const line of lines) {
      const interactive = await runProcess(SECURITY, ["-i"], { input: line, timeoutMs: 20_000 });
      console.log(
        `security -i ${line.split(" ")[0]} on a missing keychain: ${JSON.stringify(interactive)}`,
      );
      expect(interactive.kind).toBe("exited");
    }
    const direct = await runProcess(
      SECURITY,
      ["find-generic-password", "-s", "slotmirror-test-x", "-a", "y", "-w", missing],
      { timeoutMs: 20_000 },
    );
    console.log(`security find-generic-password on a missing keychain: ${JSON.stringify(direct)}`);
    expect(direct.kind).toBe("exited");
  });

  // `security -i` can end a failed write with exit 0 and no message (measured in CI for a keychain
  // that does not exist), so the store reads every write back. `default-keychain -s` refuses a
  // missing or read-only file (measured in CI), so the default keychain is broken only after it was
  // set: its file is removed, or made read-only. `set` must then end as a failure, never as a
  // silent success. Any `set` that resolves must have stored the value.
  it("fails a set into a default keychain that broke after it was chosen", async () => {
    const report: string[] = [];
    const failures: string[] = [];
    const ways = [
      ["removed file", (path: string) => rm(path, { force: true })],
      ["read-only file", (path: string) => chmod(path, 0o444)],
    ] as const;
    for (const [label, break_] of ways) {
      const broken = join(dir, `broken-${label.replace(" ", "-")}.keychain-db`);
      try {
        await security("create-keychain", "-p", PASSWORD, broken);
        await security("unlock-keychain", "-p", PASSWORD, broken);
        await security("default-keychain", "-d", "user", "-s", broken);
        await break_(broken);
        const service = `slotmirror-test-${process.pid}-${Date.now()}`;
        const raw = await runProcess(SECURITY, ["-i"], {
          input: `add-generic-password -s "${service}" -a "raw" -w "eA=="\n`,
          timeoutMs: 20_000,
        });
        const store = macosKeychain(runProcess, service);
        const set = await outcome(() => store.set(ORIGIN, SECRET));
        const answer = set.error instanceof Error ? set.error.message : "resolved";
        report.push(`${label}: raw -i add ${JSON.stringify(raw)}; store.set ${answer}`);
        console.log(`security -i add into the ${label}: ${JSON.stringify(raw)}`);
        console.log(`set into the ${label}: ${answer}`);
        if (set.error === undefined) {
          expect(await store.get(ORIGIN)).toBe(SECRET);
          await store.delete(ORIGIN);
        } else {
          expect(set.error).toBeInstanceOf(StoreFailed);
          failures.push(label);
        }
      } finally {
        await security("default-keychain", "-d", "user", "-s", keychain);
        await chmod(broken, 0o644).catch(() => undefined);
        // A removed file leaves only an entry in the search list: delete-keychain may refuse it.
        await runProcess(SECURITY, ["delete-keychain", broken], { timeoutMs: 20_000 });
        await rm(broken, { force: true });
      }
    }
    if (failures.length === 0) {
      throw new Error(
        `No way broke the write, so the read-back is unproven: ${report.join(" | ")}`,
      );
    }
  });

  // Keep this case last: it leaves the keychain locked. Measured on a GitHub macOS runner with a GUI
  // session: `find-generic-password` on a locked keychain waits for the unlock prompt and does not
  // return, and `delete-generic-password` removes the item without an unlock. So `get` times out
  // (StoreFailed); a runner without a GUI may answer at once (StoreBlocked). It must never be a miss.
  it("reads a locked keychain as a failure or a block, never as missing", async () => {
    const service = `slotmirror-test-${process.pid}-${Date.now()}`;
    const store = macosKeychain(runProcess, service);
    await store.set(ORIGIN, SECRET);
    await security("lock-keychain", keychain);
    // A read only: it must not change the state that the store is tested against.
    const find = await runProcess(
      SECURITY,
      ["find-generic-password", "-s", service, "-a", ORIGIN, "-w"],
      { timeoutMs: 10_000 },
    );
    // A read that unlocked the keychain would print the value: log only its length.
    console.log(
      `security find-generic-password after lock: ${JSON.stringify(
        find.kind === "exited" ? { ...find, stdout: `<${find.stdout.length} chars>` } : find,
      )}`,
    );
    const got = await outcome(() => store.get(ORIGIN));
    console.log(`get after lock: ${String(got.error ?? got.value)}`);
    expect(got.value).toBeUndefined();
    if (got.error instanceof StoreFailed) {
      expect(got.error.message).toContain("did not answer within 20 s");
    } else {
      expect(got.error).toBeInstanceOf(StoreBlocked);
    }
    const set = await outcome(() => store.set(ORIGIN, `${SECRET} again`));
    console.log(`set after lock: ${set.error instanceof Error ? set.error.message : "resolved"}`);
    if (set.error !== undefined) {
      expect(set.error instanceof StoreFailed || set.error instanceof StoreBlocked).toBe(true);
    }
    // `delete-generic-password` needs no unlock: the item goes, and the store must say so.
    const deleted = await outcome(() => store.delete(ORIGIN));
    console.log(`delete after lock: ${String(deleted.error ?? deleted.value)}`);
    expect(deleted.error).toBeUndefined();
    expect(deleted.value).toBe(true);
    await security("unlock-keychain", "-p", PASSWORD, keychain);
    const after = await runProcess(
      SECURITY,
      ["find-generic-password", "-s", service, "-a", ORIGIN, "-w"],
      { timeoutMs: 20_000 },
    );
    expect(after).toMatchObject({ kind: "exited", code: 44, stdout: "" });
  }, 120_000);
});
