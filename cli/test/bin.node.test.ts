import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { VERSION } from "../src/version.ts";
import { TOKEN } from "./fake-fetch.ts";

const run = promisify(execFile);
const CLI_DIR = fileURLToPath(new URL("..", import.meta.url));
// The compiler's own script, run by this Node: `.bin/tsc` is a shell shim on Windows.
const TSC = fileURLToPath(new URL("../../node_modules/typescript/bin/tsc", import.meta.url));
const BODY = '{"accounts":[],"truncated":false}';

let address = "";
const seen: { url?: string; headers?: IncomingHttpHeaders } = {};
const server = createServer((request, response) => {
  seen.url = request.url;
  seen.headers = request.headers;
  if (request.headers.authorization !== `Bearer ${TOKEN}`) {
    response.writeHead(401, { "content-type": "application/problem+json" });
    const problem = { type: "about:blank", title: "Unauthorized", status: 401 };
    response.end(JSON.stringify({ ...problem, code: "unauthorized", detail: "Invalid token." }));
    return;
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(BODY);
});

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

/** The CLI as a Node process. The exit code of a failed process is in the error. */
async function slotmirror(entry: string, argv: string[], token = TOKEN) {
  const env = { PATH: process.env["PATH"], SLOTMIRROR_URL: address, SLOTMIRROR_TOKEN: token };
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      ["--disable-warning=ExperimentalWarning", entry, ...argv],
      { env },
    );
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
}

describe("the slotmirror process", () => {
  it("reads the environment, calls the API and prints its answer", async () => {
    const ran = await slotmirror(join(CLI_DIR, "src/bin.ts"), ["accounts", "--json"]);
    expect(ran).toEqual({ code: 0, stdout: `${BODY}\n`, stderr: "" });
    expect(seen.url).toBe("/api/v1/accounts");
    expect(seen.headers?.["user-agent"]).toBe(`slotmirror-cli/${VERSION}`);
  });

  it("exits with the code of a refused token and prints no token", async () => {
    const wrong = "sm_pat_wrong-token-not-printed";
    const ran = await slotmirror(join(CLI_DIR, "src/bin.ts"), ["accounts"], wrong);
    expect(ran.code).toBe(4);
    expect(ran.stderr).toBe("slotmirror: Invalid token. Check SLOTMIRROR_TOKEN.\n");
    expect(ran.stdout + ran.stderr).not.toContain(wrong);
  });

  it("runs as the JavaScript that the package ships", async () => {
    const out = await mkdtemp(join(tmpdir(), "slotmirror-cli-"));
    try {
      await run(process.execPath, [
        TSC,
        "-p",
        join(CLI_DIR, "tsconfig.build.json"),
        "--outDir",
        out,
      ]);
      const ran = await slotmirror(join(out, "bin.js"), ["accounts", "--json"]);
      expect(ran).toEqual({ code: 0, stdout: `${BODY}\n`, stderr: "" });
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  });

  it("has the version of its package", async () => {
    const pkg = JSON.parse(await readFile(join(CLI_DIR, "package.json"), "utf8")) as {
      version: string;
    };
    expect(VERSION).toBe(pkg.version);
  });
});
