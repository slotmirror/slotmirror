import { homedir } from "node:os";
import type { Credentials } from "../credentials.ts";
import {
  loginStore,
  macosKeychain,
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
): SecretStore | undefined {
  if (platform === "darwin") return macosKeychain(runProcess);
  if (platform === "win32") {
    const root = env["SystemRoot"] ?? "C:\\Windows";
    return windowsCredentialManager(
      runProcess,
      `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
    );
  }
  if (platform === "linux" || platform === "freebsd" || platform === "openbsd") {
    return secretTool(runProcess);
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
