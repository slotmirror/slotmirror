import process from "node:process";
import { describe, expect, it } from "vitest";
import { secretTool, StoreFailed } from "../src/login/index.ts";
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

    // Keep this case last: it leaves the keyring locked. Headless, no prompter can unlock it, so a
    // delete either fails or unlocks and removes. It must never answer "nothing there" while the
    // item exists (`clear` alone exits 1 without a message for a locked item).
    it("does not report a locked item as missing on delete", async () => {
      const service = `slotmirror-test-${process.pid}-${Date.now()}`;
      const store = secretTool(runProcess, service);
      await store.set(ORIGIN, SECRET);
      const locked = await runProcess("secret-tool", ["lock"], { timeoutMs: 20_000 });
      console.log(`secret-tool lock: ${JSON.stringify(locked)}`);
      expect(locked).toMatchObject({ kind: "exited", code: 0 });
      const outcome = await store.delete(ORIGIN).then(
        (deleted) => ({ deleted }),
        (error: unknown) => ({ failed: error instanceof StoreFailed, message: String(error) }),
      );
      console.log(`delete after lock: ${JSON.stringify(outcome)}`);
      expect(outcome).not.toEqual({ deleted: false });
    });
  },
);
