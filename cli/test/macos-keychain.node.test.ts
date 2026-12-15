import { mkdtemp, rm } from "node:fs/promises";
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
// that runs it: it runs only in CI (`CI`) on a runner (`RUNNER_TEMP`), and only when
// SLOTMIRROR_MACOS_KEYCHAIN_TEST is set, which the CI job `cli-macos-keychain` does. Locally it is
// skipped and never touches a login keychain.
const enabled =
  process.platform === "darwin" &&
  Boolean(process.env["SLOTMIRROR_MACOS_KEYCHAIN_TEST"]) &&
  Boolean(process.env["CI"]) &&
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
    await security("default-keychain", "-d", "user", "-s", ...previousDefault);
    await security("list-keychains", "-d", "user", "-s", ...previousList);
    await security("delete-keychain", keychain);
    await rm(dir, { recursive: true, force: true });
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

  // Keep this case last: it leaves the keychain locked. Headless, no prompt can unlock it. The
  // store must say "locked" (`StoreBlocked`), never "not there" and never `false` from a delete.
  it("reports a locked keychain as blocked on get and delete, never as missing", async () => {
    const service = `slotmirror-test-${process.pid}-${Date.now()}`;
    const store = macosKeychain(runProcess, service);
    await store.set(ORIGIN, SECRET);
    await security("lock-keychain", keychain);
    const find = await runProcess(
      SECURITY,
      ["find-generic-password", "-s", service, "-a", ORIGIN, "-w"],
      { timeoutMs: 10_000 },
    );
    const remove = await runProcess(
      SECURITY,
      ["delete-generic-password", "-s", service, "-a", ORIGIN],
      { timeoutMs: 10_000 },
    );
    // A read that unlocked the keychain would print the value: log only that it did.
    const shown = (result: ProcessResult) =>
      JSON.stringify(
        result.kind === "exited"
          ? { ...result, stdout: `<${result.stdout.length} chars>` }
          : result,
      );
    console.log(`security find-generic-password after lock: ${shown(find)}`);
    console.log(`security delete-generic-password after lock: ${shown(remove)}`);
    const got = await outcome(() => store.get(ORIGIN));
    const deleted = await outcome(() => store.delete(ORIGIN));
    console.log(`get after lock: ${String(got.error ?? got.value)}`);
    console.log(`delete after lock: ${String(deleted.error ?? deleted.value)}`);
    expect(got.error).toBeInstanceOf(StoreBlocked);
    // A delete may also remove the item without an unlock; it must never answer false.
    if (deleted.error === undefined) expect(deleted.value).toBe(true);
    else expect(deleted.error).toBeInstanceOf(StoreBlocked);
  }, 90_000);
});
