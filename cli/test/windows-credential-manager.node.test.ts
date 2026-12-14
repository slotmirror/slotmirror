import process from "node:process";
import { describe, expect, it } from "vitest";
import {
  BLOB_LIMIT,
  StoreDamaged,
  StoreFailed,
  StoreUnavailable,
  windowsCredentialManager,
  type ProcessResult,
  type ProcessRunner,
} from "../src/login/index.ts";
import { systemKeychain } from "../src/node/index.ts";
import { runProcess } from "../src/node/process-runner.ts";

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

  it("reports a value that is not base64 as a damaged store", async () => {
    const store = windowsCredentialManager(
      fakeRunner([exited(0, "%%% not base64")]).run,
      POWERSHELL,
    );
    await expect(store.get(ORIGIN)).rejects.toThrow(StoreDamaged);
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

  it("is unavailable without powershell.exe, and fails on a timeout", async () => {
    const missing = windowsCredentialManager(fakeRunner([{ kind: "missing" }]).run, POWERSHELL);
    await expect(missing.get(ORIGIN)).rejects.toThrow(StoreUnavailable);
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

  it("is the keychain of win32, started from the system folder", () => {
    expect(systemKeychain("win32", { SystemRoot: "D:\\Win" })?.name).toBe(
      "the Windows Credential Manager",
    );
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
