import { spawn } from "node:child_process";
import type { ProcessResult, ProcessRunner } from "../login/index.ts";

/** Output beyond this is dropped: a keychain answer is a few kilobytes. */
const MAX_OUTPUT = 1024 * 1024;

/** Runs a program without a shell; `input` goes to its stdin, never into its arguments. */
export const runProcess: ProcessRunner = (command, args, { input, timeoutMs }) =>
  new Promise<ProcessResult>((resolve) => {
    const child = spawn(command, args, { shell: false, windowsHide: true, stdio: "pipe" });
    let stdout = "";
    let stderr = "";
    let done = false;
    const finish = (result: ProcessResult) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish({ kind: "timeout" });
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (stdout.length < MAX_OUTPUT) stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < MAX_OUTPUT) stderr += chunk;
    });
    child.on("error", (error: Error & { code?: string }) => {
      if (error.code === "ENOENT") finish({ kind: "missing" });
      else finish({ kind: "exited", code: -1, stdout: "", stderr: error.message });
    });
    child.on("close", (code) => finish({ kind: "exited", code: code ?? -1, stdout, stderr }));
    // A program that exits before it reads its input closes the pipe; that is not an error here.
    child.stdin.on("error", () => {});
    child.stdin.end(input ?? "");
  });
