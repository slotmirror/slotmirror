import process from "node:process";
import { describe, expect, it } from "vitest";
import {
  BLOB_LIMIT,
  loginStore,
  StoreBlocked,
  StoreDamaged,
  StoreFailed,
  StoreUnavailable,
  windowsCredentialManager,
  type ProcessResult,
  type ProcessRunner,
} from "../src/login/index.ts";
import { systemKeychain } from "../src/node/index.ts";
import { runProcess } from "../src/node/process-runner.ts";
import { memoryStore } from "./fake-oauth.ts";

const SECRET = '{"accessToken":"sm_oat_secret-value","refreshToken":"sm_ort_secret"}';
const ORIGIN = "https://sync.example.com";
const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const encoded = (text: string) => Buffer.from(text).toString("base64");

function fakeRunner(answers: ProcessResult[]) {
  const calls: {
    command: string;
    args: readonly string[];
    input: string | undefined;
    timeoutMs: number;
  }[] = [];
  const run: ProcessRunner = (command, args, options) => {
    calls.push({ command, args, input: options.input, timeoutMs: options.timeoutMs });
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

/** The script that a call sent, decoded from `-EncodedCommand` (base64 of UTF-16LE). */
const scriptOf = (args: readonly string[]) =>
  Buffer.from(args[3] ?? "", "base64").toString("utf16le");

describe("the Windows Credential Manager", () => {
  it("passes the target and the value on stdin, never in the arguments", async () => {
    const { run, calls } = fakeRunner([exited(0)]);
    await windowsCredentialManager(run, POWERSHELL).set(ORIGIN, SECRET);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.command).toBe(POWERSHELL);
    expect(calls[0]?.args.slice(0, 3)).toEqual([
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
    ]);
    expect(calls[0]?.input).toBe(`slotmirror:${ORIGIN}\n${encoded(SECRET)}\n`);
    expect(calls[0]?.timeoutMs).toBe(20_000);
    const visible = [...(calls[0]?.args ?? []), scriptOf(calls[0]?.args ?? [])].join("\n");
    expect(visible).not.toContain("sm_oat_secret-value");
    expect(visible).not.toContain(encoded(SECRET));
    expect(visible).not.toContain(ORIGIN);
  });

  it("writes a generic credential of local-machine persistence, from stdin", async () => {
    const { run, calls } = fakeRunner([exited(0)]);
    await windowsCredentialManager(run, POWERSHELL).set(ORIGIN, SECRET);
    const script = scriptOf(calls[0]?.args ?? []);
    expect(script).toContain("credential.Type = 1;");
    expect(script).toContain("credential.Persist = 2;");
    expect(script).toContain("[Console]::In.ReadLine()");
  });

  it("reads and decodes a value, and knows exit 44 as not found", async () => {
    const { run, calls } = fakeRunner([exited(0, encoded(SECRET)), exited(44)]);
    const store = windowsCredentialManager(run, POWERSHELL);
    expect(await store.get(ORIGIN)).toBe(SECRET);
    expect(await store.get(ORIGIN)).toBeUndefined();
    expect(calls[0]?.input).toBe(`slotmirror:${ORIGIN}\n`);
    expect(scriptOf(calls[0]?.args ?? [])).toContain("CredRead(");
  });

  it("fails a read with any other exit code and names the cause", async () => {
    const { run } = fakeRunner([
      exited(1, "", "CredReadW failed: The logon session does not exist.\r\nat line 3"),
      exited(-1, "", "spawn failed: EACCES"),
    ]);
    const store = windowsCredentialManager(run, POWERSHELL);
    await expect(store.get(ORIGIN)).rejects.toThrow(
      "the Windows Credential Manager could not read the sign-in: CredReadW failed: The logon session does not exist.",
    );
    await expect(store.get(ORIGIN)).rejects.toThrow(StoreFailed);
  });

  it("reports a foreign entry that is not UTF-8 as a damaged store", async () => {
    // The Credential Manager UI stores a password as UTF-16LE. The script returns its bytes as
    // valid base64, and the bytes are not UTF-8.
    const foreign = Buffer.from("pässword", "utf16le").toString("base64");
    const invalid = Buffer.from([0xff, 0xfe, 0x41]).toString("base64");
    const store = windowsCredentialManager(
      fakeRunner([exited(0, foreign), exited(0, invalid)]).run,
      POWERSHELL,
    );
    await expect(store.get(ORIGIN)).rejects.toThrow(StoreDamaged);
    await expect(store.get(ORIGIN)).rejects.toThrow(StoreDamaged);
  });

  it("checks the language mode before it compiles the P/Invoke code", async () => {
    const { run, calls } = fakeRunner([exited(0), exited(0), exited(0)]);
    const store = windowsCredentialManager(run, POWERSHELL);
    await store.get(ORIGIN);
    await store.set(ORIGIN, SECRET);
    await store.delete(ORIGIN);
    for (const call of calls) {
      const script = scriptOf(call.args);
      const mode = script.indexOf("$ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage'");
      expect(mode).toBeGreaterThan(-1);
      expect(mode).toBeLessThan(script.indexOf("Add-Type"));
      expect(script).toContain("catch { exit 45 }");
      expect(script).toContain("if ($code -eq 1312) { exit 46 }");
    }
  });

  it("fails a write that the script refused", async () => {
    const { run } = fakeRunner([exited(1, "", "CredWriteW failed: Access is denied.")]);
    await expect(windowsCredentialManager(run, POWERSHELL).set(ORIGIN, SECRET)).rejects.toThrow(
      "could not store the sign-in: CredWriteW failed: Access is denied.",
    );
  });

  it("refuses a value over the blob limit without a call, and takes one at the limit", async () => {
    const { run, calls } = fakeRunner([exited(0)]);
    const store = windowsCredentialManager(run, POWERSHELL);
    await expect(store.set(ORIGIN, "x".repeat(BLOB_LIMIT + 1))).rejects.toThrow(
      `too long for the Windows Credential Manager (${BLOB_LIMIT + 1} of ${BLOB_LIMIT} bytes)`,
    );
    // The limit counts bytes of UTF-8, not characters.
    await expect(store.set(ORIGIN, "ü".repeat(BLOB_LIMIT / 2 + 1))).rejects.toThrow(StoreFailed);
    expect(calls).toEqual([]);
    await store.set(ORIGIN, "x".repeat(BLOB_LIMIT));
    expect(calls).toHaveLength(1);
  });

  it("deletes, and knows exit 44 as nothing to delete", async () => {
    const { run, calls } = fakeRunner([exited(0), exited(44), exited(1, "", "CredDeleteW failed")]);
    const store = windowsCredentialManager(run, POWERSHELL);
    expect(await store.delete(ORIGIN)).toBe(true);
    expect(await store.delete(ORIGIN)).toBe(false);
    await expect(store.delete(ORIGIN)).rejects.toThrow("could not delete the sign-in");
    expect(calls[0]?.input).toBe(`slotmirror:${ORIGIN}\n`);
    expect(scriptOf(calls[0]?.args ?? [])).toContain("CredDelete(");
  });

  it.each([
    [45, "constrained language mode"],
    [46, "no credential set for this Windows session"],
  ])("is blocked for exit %i, and names the way out", async (code, cause) => {
    for (const operation of ["get", "set", "delete"] as const) {
      const { run } = fakeRunner([exited(code)]);
      const store = windowsCredentialManager(run, POWERSHELL);
      const attempt = () =>
        operation === "get"
          ? store.get(ORIGIN)
          : operation === "set"
            ? store.set(ORIGIN, SECRET)
            : store.delete(ORIGIN);
      const error = await attempt().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(StoreBlocked);
      expect((error as Error).message).toContain(cause);
      expect((error as Error).message).toContain("--insecure-storage");
      expect((error as Error).message).toContain("SLOTMIRROR_TOKEN");
    }
  });

  it.each([45, 46])(
    "lets `login --insecure-storage` and a later read work on exit %i, and fails a secure login",
    async (code) => {
      const run: ProcessRunner = () => Promise.resolve(exited(code));
      const file = memoryStore("the test file");
      const store = loginStore(windowsCredentialManager(run, POWERSHELL), file.store);
      const login = {
        url: ORIGIN,
        clientId: "client",
        accessToken: "sm_oat_file",
        refreshToken: "sm_ort_file",
        expiresAt: "2030-01-01T00:00:00.000Z",
      };
      await store.write(login, { insecure: true, makeDefault: true });
      expect(await store.read(ORIGIN)).toEqual({ login, insecure: true });
      await expect(store.write(login, { insecure: false, makeDefault: true })).rejects.toThrow(
        StoreBlocked,
      );
    },
  );

  it("still fails `login --insecure-storage` for a real store failure", async () => {
    const run: ProcessRunner = () =>
      Promise.resolve(exited(1, "", "CredWriteW failed: Access is denied."));
    const store = loginStore(windowsCredentialManager(run, POWERSHELL), memoryStore("file").store);
    const login = {
      url: ORIGIN,
      clientId: "client",
      accessToken: "sm_oat_file",
      refreshToken: "sm_ort_file",
      expiresAt: "2030-01-01T00:00:00.000Z",
    };
    await expect(store.write(login, { insecure: true, makeDefault: true })).rejects.toThrow(
      StoreFailed,
    );
  });

  it("is unavailable without powershell.exe, and fails on a timeout", async () => {
    const missing = windowsCredentialManager(fakeRunner([{ kind: "missing" }]).run, POWERSHELL);
    const error = await missing.get(ORIGIN).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StoreUnavailable);
    expect(error).not.toBeInstanceOf(StoreBlocked);
    const slow = windowsCredentialManager(fakeRunner([{ kind: "timeout" }]).run, POWERSHELL);
    await expect(slow.get(ORIGIN)).rejects.toThrow("did not answer within 20 s");
  });

  it("refuses a key that is not an origin, without a call", async () => {
    const { run, calls } = fakeRunner([]);
    await expect(windowsCredentialManager(run, POWERSHELL).get("a b\nc")).rejects.toThrow(
      StoreFailed,
    );
    expect(calls).toEqual([]);
  });

  it.each([
    ["a set", { SystemRoot: "D:\\Win" }, "D:\\Win"],
    ["a trailing-slash", { SystemRoot: "D:\\Win\\" }, "D:\\Win"],
    ["an empty", { SystemRoot: "" }, "C:\\Windows"],
    ["an unset", {}, "C:\\Windows"],
    ["a relative", { SystemRoot: "evil\\dir" }, "C:\\Windows"],
    ["a drive-relative", { SystemRoot: "D:Win" }, "C:\\Windows"],
    ["a UNC", { SystemRoot: "\\\\host\\share\\Windows" }, "C:\\Windows"],
    ["a rooted", { SystemRoot: "\\Windows" }, "C:\\Windows"],
    ["a forward-slash drive", { SystemRoot: "D:/Win" }, "D:\\Win"],
  ])("starts powershell.exe from the system folder for %s SystemRoot", async (_, env, root) => {
    const { run, calls } = fakeRunner([exited(44)]);
    const store = systemKeychain("win32", env, run);
    expect(store?.name).toBe("the Windows Credential Manager");
    await store?.get(ORIGIN);
    expect(calls[0]?.command).toBe(`${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`);
  });

  it("has no keychain for an unknown platform", () => {
    expect(systemKeychain("aix")).toBeUndefined();
  });
});

// Writes, reads and deletes one entry with a throwaway service name in the real Credential
// Manager. Runs on Windows only: the CI job `cli-windows` runs it; no other platform can.
describe.skipIf(process.platform !== "win32")("the real Windows Credential Manager", () => {
  const powershell = `${process.env["SystemRoot"] ?? "C:\\Windows"}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;

  it("stores, replaces, reads and deletes a value under a throwaway service", async () => {
    const service = `slotmirror-test-${process.pid}-${Date.now()}`;
    const store = windowsCredentialManager(runProcess, powershell, service);
    const long = "ü".repeat(BLOB_LIMIT / 2);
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
    console.log(`Credential Manager round trip: ${Date.now() - started} ms for 6 PowerShell calls`);
  });
});
