import { spawn as nodeSpawn } from "node:child_process";
import { browserCommand, type BrowserOpener } from "../login/index.ts";

type Spawn = (
  command: string,
  args: readonly string[],
  options: { stdio: "ignore"; detached: boolean; shell: false; windowsHide: boolean },
) => { once(event: "spawn" | "error", listener: () => void): unknown; unref(): void };

/** Starts the platform's opener without a shell and without waiting for the browser. */
export function browserOpener(platform: string, spawn: Spawn = nodeSpawn): BrowserOpener {
  return (url) => {
    const command = browserCommand(platform, url);
    if (!command) return Promise.resolve(false);
    return new Promise((resolve) => {
      const child = spawn(command.command, command.args, {
        stdio: "ignore",
        detached: true,
        shell: false,
        windowsHide: true,
      });
      child.once("spawn", () => {
        child.unref();
        resolve(true);
      });
      child.once("error", () => resolve(false));
    });
  };
}
