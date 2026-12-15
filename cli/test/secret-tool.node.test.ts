import process from "node:process";
import { describe, expect, it } from "vitest";
import { secretTool, StoreBlocked } from "../src/login/index.ts";
import { runProcess } from "../src/node/process-runner.ts";

const ORIGIN = "https://sync.example.com";
const SECRET = '{"accessToken":"sm_oat_secret-value","refreshToken":"sm_ort_secret"}';

// Runs `secret-tool` against a real Secret Service with a throwaway service name. It needs
// `libsecret-tools` and a running Secret Service with an unlocked collection, so it runs only when
// SLOTMIRROR_SECRET_SERVICE_TEST is set: the CI job `cli-linux-keyring` sets it inside
// `dbus-run-session` with `gnome-keyring-daemon`. Locally and in other jobs it is skipped.
describe.skipIf(process.platform !== "linux" || !process.env["SLOTMIRROR_SECRET_SERVICE_TEST"])(
  "the real Secret Service through secret-tool",
  () => {
    const attributes = (service: string, key: string) => ["service", service, "account", key];

    it("answers a miss with exit 1 and no error line, for lookup and for clear", async () => {
      const service = `slotmirror-test-${process.pid}-${Date.now()}`;
      const lookup = await runProcess("secret-tool", ["lookup", ...attributes(service, ORIGIN)], {
        timeoutMs: 20_000,
      });
      const clear = await runProcess("secret-tool", ["clear", ...attributes(service, ORIGIN)], {
        timeoutMs: 20_000,
      });
      console.log(`secret-tool lookup miss: ${JSON.stringify(lookup)}`);
      console.log(`secret-tool clear miss: ${JSON.stringify(clear)}`);
      expect(lookup).toMatchObject({ kind: "exited", code: 1, stdout: "" });
      expect(clear).toMatchObject({ kind: "exited", code: 1, stdout: "" });
    });

    it("stores, replaces, reads and deletes a value under a throwaway service", async () => {
      const service = `slotmirror-test-${process.pid}-${Date.now()}`;
      const store = secretTool(runProcess, service);
      const long = "ü".repeat(2000);
      const started = Date.now();
      try {
        // A miss is no failure, whatever the tool prints on stderr.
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
      console.log(`Secret Service round trip: ${Date.now() - started} ms for 8 secret-tool calls`);
    });

    // Keep this case last: it leaves the keyring locked. Headless, no prompter can unlock it, so
    // `lookup` and `clear` cannot see the item (both exit 1 without a message, like a miss). The
    // store must say "locked" (`StoreBlocked`), never "not there" and never `false` from a delete.
    it("reports a locked item as blocked on get and delete, never as missing", async () => {
      const service = `slotmirror-test-${process.pid}-${Date.now()}`;
      const store = secretTool(runProcess, service);
      await store.set(ORIGIN, SECRET);
      const locked = await runProcess("secret-tool", ["lock"], { timeoutMs: 20_000 });
      const lookup = await runProcess("secret-tool", ["lookup", ...attributes(service, ORIGIN)], {
        timeoutMs: 20_000,
      });
      const search = await runProcess(
        "secret-tool",
        ["search", "--all", ...attributes(service, ORIGIN)],
        { timeoutMs: 20_000 },
      );
      // Only a locked keyring is read: its items carry no secret. Redact a `secret =` line anyway.
      const shown = (result: unknown) =>
        JSON.stringify(result).replace(/secret = [^\\]*/g, "secret = <redacted>");
      console.log(`secret-tool lock: ${shown(locked)}`);
      console.log(`secret-tool lookup after lock: ${shown(lookup)}`);
      console.log(`secret-tool search --all after lock: ${shown(search)}`);
      expect(locked).toMatchObject({ kind: "exited", code: 0 });
      // The lock took effect: lookup cannot read the item, and search still lists it.
      expect(lookup).toMatchObject({ kind: "exited", code: 1, stdout: "" });
      expect(search).toMatchObject({ kind: "exited", code: 0 });
      expect(search.kind === "exited" ? search.stdout : "").toMatch(/^\[[^\]\n]+\]$/m);
      const outcome = (call: () => Promise<unknown>) =>
        call().then(
          (value) => ({ value, error: undefined as unknown }),
          (error: unknown) => ({ value: undefined as unknown, error }),
        );
      const got = await outcome(() => store.get(ORIGIN));
      const deleted = await outcome(() => store.delete(ORIGIN));
      console.log(`get after lock: ${String(got.error ?? got.value)}`);
      console.log(`delete after lock: ${String(deleted.error ?? deleted.value)}`);
      expect(got.error).toBeInstanceOf(StoreBlocked);
      // A delete may also unlock and remove the item; it must never answer false.
      if (deleted.error === undefined) expect(deleted.value).toBe(true);
      else expect(deleted.error).toBeInstanceOf(StoreBlocked);
    });
  },
);
