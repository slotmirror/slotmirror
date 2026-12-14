import { homedir } from "node:os";
import { win32 } from "node:path";
import type { Credentials } from "../credentials.ts";
import {
  loginStore,
  macosKeychain,
  type ProcessRunner,
  secretTool,
  storedLoginCredentials,
  windowsCredentialManager,
  type SecretStore,
  type SessionPorts,
} from "../login/index.ts";
import { configDir } from "./config-dir.ts";
import { fileStore } from "./file-store.ts";
import { fileLock } from "./lock.ts";
import { loopbackListener } from "./loopback.ts";
import { browserOpener } from "./open-browser.ts";
import { runProcess } from "./process-runner.ts";

/**
 * The Node adapters of the CLI's ports. Only `bin.ts` imports this folder; everything else runs
 * on web APIs, also in the Workers test runtime.
 */

/** The keychain of the platform, or undefined if the CLI has none for it. */
export function systemKeychain(
  platform: string,
  env: Readonly<Record<string, string | undefined>> = {},
  run: ProcessRunner = runProcess,
): SecretStore | undefined {
  if (platform === "darwin") return macosKeychain(run);
  if (platform === "win32") {
    // A relative `SystemRoot` could start a program of the current folder.
    const configured = env["SystemRoot"] ?? "";
    const root = win32.isAbsolute(configured) ? configured : "C:\\Windows";
    return windowsCredentialManager(
      run,
      win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
    );
  }
  if (platform === "linux" || platform === "freebsd" || platform === "openbsd") {
    return secretTool(run);
  }
  return undefined;
}

export interface NodeSession {
  session: SessionPorts;
  storedLogin: (origin: string | undefined) => Promise<Credentials>;
}

export function nodeSession(
  env: Readonly<Record<string, string | undefined>>,
  platform: string,
  warn: (text: string) => void,
): NodeSession {
  const dir = configDir(env, platform, homedir());
  const lock = fileLock(dir);
  const store = loginStore(systemKeychain(platform, env), fileStore(dir, lock));
  return {
    session: {
      store,
      lock,
      listener: loopbackListener(),
      openBrowser: browserOpener(platform),
    },
    storedLogin: storedLoginCredentials({
      store,
      lock,
      fetch: (request) => globalThis.fetch(request),
      now: Date.now,
      warn,
    }),
  };
}
