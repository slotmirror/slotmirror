#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import process from "node:process";
import { environmentCredentials } from "./credentials.ts";
import { run } from "./run.ts";

// The Node entry: everything else runs on web APIs only. The exit code is set, not forced, so that
// Node writes all of stdout before it exits.
process.exitCode = await run(process.argv.slice(2), {
  credentials: environmentCredentials(process.env),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  readFile: (path) => readFile(path, "utf8"),
  readStdin: async () => {
    const chunks: string[] = [];
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) chunks.push(String(chunk));
    return chunks.join("");
  },
});
