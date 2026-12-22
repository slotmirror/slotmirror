/**
 * Measures the CPU time of `/mcp` requests in workerd: the first request of a new isolate, the
 * next ones, and a warm isolate. Usage and limits: scripts/README.md.
 *
 *   pnpm mcp:cpu --method tools/list --root ../slotmirror-main
 *
 * One workerd process runs a small host Worker. It loads the app into a new isolate per sample,
 * through a worker loader. The script reads the CPU counters of the process before and after each
 * request. The app gets a D1 stand-in with fixed rows, so no database work is in a sample.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { build } from "esbuild";

const { values: options } = parseArgs({
  options: {
    method: { type: "string", default: "server/discover" },
    cold: { type: "string", default: "50" },
    warm: { type: "string", default: "500" },
    /** Adds a busy loop of this many ms to each request, to prove that the script sees cost. */
    burn: { type: "string", default: "0" },
    /** The checkout to measure, for a comparison of two versions with one script. */
    root: { type: "string", default: "." },
  },
});

const root = resolve(options.root);
const ORIGIN = "https://slotmirror.example";
const SESSION_SECRET = "mcp-cpu-session-secret-of-32-characters";
const VERSION = "2026-07-28";
const COMPATIBILITY_DATE = "2026-10-25";

const APP_ENV = {
  ALLOWED_EMAILS: "owner@example.com,other@example.com",
  ALLOWED_DOMAINS: "org.example",
  ADMIN_EMAILS: "admin@example.com",
  PUBLIC_URL: ORIGIN,
  MCP_ENABLED: "1",
  MCP_EVENTS_ENABLED: "1",
  MCP_FREEBUSY_ENABLED: "1",
  SESSION_SECRET,
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, "x").toString("base64"),
  MICROSOFT_CLIENT_ID: "id",
  MICROSOFT_CLIENT_SECRET: "secret",
  BURN_MS: options.burn,
};

/** The app with fixed rows in place of D1. `/idle` answers without the app: the harness alone. */
const APP_ENTRY = `
import worker from "./src/index.tsx";
const expiresAt = "2099-01-01T00:00:00.000Z";
function rowOf(sql) {
  if (sql.includes("FROM oauth_grants"))
    return { userId: "u1", sessionVersion: 0, generation: 1, expiresAt, scope: "mcp:read mcp:events" };
  if (sql.includes("FROM users"))
    return { id: "u1", orgId: "default", email: "owner@example.com", tenantId: null, policy: "{}", mcpForMembers: "all" };
  return null;
}
const meta = { changes: 1, rows_read: 1 };
const statement = (sql) => ({
  sql,
  bind() { return this; },
  first: async () => rowOf(sql),
  all: async () => ({ results: [], meta }),
  run: async () => ({ results: [], meta }),
});
const DB = {
  prepare: statement,
  batch: async (list) =>
    list.map(({ sql }) => ({ results: sql.includes("RETURNING calls") ? [{ calls: 1 }] : [], meta })),
};
export default {
  async fetch(request, env, ctx) {
    if (request.url.endsWith("/idle")) return new Response(await request.text());
    const start = performance.now();
    while (performance.now() - start < Number(env.BURN_MS)) {}
    return worker.fetch(request, { ...env, DB }, ctx);
  },
};`;

const HOST = `export default {
  fetch(request, env) {
    const headers = new Headers(request.headers);
    const app = env.LOADER.get(headers.get("x-isolate"), () => ({
      compatibilityDate: "${COMPATIBILITY_DATE}",
      mainModule: "app.js",
      modules: { "app.js": env.CODE },
      env: env.APP_ENV,
      globalOutbound: null,
    }));
    headers.delete("x-isolate");
    const url = "${ORIGIN}" + new URL(request.url).pathname;
    return app.getEntrypoint().fetch(new Request(url, { method: "POST", headers, body: request.body }));
  },
};`;

const config = (port: number) => `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [(name = "host", worker = .host)],
  sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "host")],
);
const host :Workerd.Worker = (
  modules = [(name = "host.js", esModule = embed "host.js")],
  compatibilityDate = "${COMPATIBILITY_DATE}",
  bindings = [
    (name = "LOADER", workerLoader = (id = "apps")),
    (name = "CODE", text = embed "app.js"),
    (name = "APP_ENV", json = embed "env.json"),
  ],
);`;

/** The app as wrangler bundles it: one unminified ES module that keeps function names. */
async function bundle(): Promise<string> {
  const { outputFiles } = await build({
    stdin: { contents: APP_ENTRY, resolveDir: root, loader: "js" },
    bundle: true,
    write: false,
    format: "esm",
    target: "es2024",
    platform: "neutral",
    mainFields: ["workerd", "worker", "browser", "module", "main"],
    conditions: ["workerd", "worker", "browser"],
    external: ["cloudflare:*", "node:*"],
    jsx: "automatic",
    jsxImportSource: "hono/jsx",
    keepNames: true,
    logLevel: "error",
  });
  return outputFiles[0]?.text ?? "";
}

function freePort(): Promise<number> {
  return new Promise((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => done(typeof address === "object" && address ? address.port : 0));
    });
  });
}

interface Usage {
  /** CPU time of all threads of the process, in ms. */
  ms: number;
  /** Retired instructions, in millions. Only macOS reports them. They do not depend on load. */
  instructions: number;
}

/** `proc_pid_rusage` of macOS. Node has no binding for it, and `ps` rounds to 10 ms. */
const MAC_USAGE = `
import ctypes, sys
libproc = ctypes.CDLL("/usr/lib/libproc.dylib")
timebase = (ctypes.c_uint32 * 2)()
ctypes.CDLL("/usr/lib/libSystem.dylib").mach_timebase_info(timebase)
usage = (ctypes.c_uint64 * 64)()
for line in sys.stdin:
    if libproc.proc_pid_rusage(int(line), 4, usage) != 0: sys.exit("proc_pid_rusage failed")
    print((usage[2] + usage[3]) * timebase[0] // timebase[1], usage[31], flush=True)
`;

/** Returns a function that reads the CPU counters of the process `pid`. */
function usageReader(pid: number): { read: () => Promise<Usage>; close: () => void } {
  if (process.platform === "linux") {
    const read = async () => {
      const threads = readdirSync(`/proc/${pid}/task`);
      const times = threads.map((id) =>
        Number(readFileSync(`/proc/${pid}/task/${id}/schedstat`, "utf8").split(" ")[0]),
      );
      return { ms: times.reduce((sum, ns) => sum + ns, 0) / 1e6, instructions: Number.NaN };
    };
    return { read, close() {} };
  }
  if (process.platform !== "darwin") throw new Error("mcp-cpu runs on macOS and Linux only");
  const helper = spawn("python3", ["-c", MAC_USAGE], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: helper.stdout })[Symbol.asyncIterator]();
  return {
    async read() {
      helper.stdin.write(`${pid}\n`);
      const { value, done } = await lines.next();
      if (done) throw new Error("the CPU counter helper ended");
      const [ns = 0, count = 0] = String(value).split(" ").map(Number);
      return { ms: ns / 1e6, instructions: count / 1e6 };
    },
    close: () => helper.stdin.end(),
  };
}

function accessToken(): string {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const claims = { typ: "access", grant: "g1", gen: 1, aud: `${ORIGIN}/mcp`, exp };
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const hmac = createHmac("sha256", `${SESSION_SECRET}\u0000mcp-oauth`).update(payload);
  return `sm_oat_${payload}.${hmac.digest("base64url")}`;
}

/** A request of a 2026-07-28 client. `initialize` and `ping` exist only in the older protocol. */
function mcpRequest(method: string): { headers: Record<string, string>; body: string } {
  const legacy = method === "initialize" || method === "ping";
  const name = method === "tools/call" ? "list_accounts" : undefined;
  const params = {
    ...(name ? { name, arguments: {} } : {}),
    ...(legacy ? {} : { _meta: { "io.modelcontextprotocol/protocolVersion": VERSION } }),
  };
  return {
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${accessToken()}`,
      ...(legacy ? {} : { "mcp-protocol-version": VERSION, "mcp-method": method }),
      ...(name ? { "mcp-name": name } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  };
}

function quantiles(values: number[]): string {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (q: number) => sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)] ?? Number.NaN;
  return [0.5, 0.95, 0.99, 1].map((q) => at(q).toFixed(2).padStart(8)).join("");
}

// The workerd that wrangler runs, so that the version is the one of `pnpm dev`.
const fromWrangler = createRequire(realpathSync(join(root, "node_modules/wrangler/package.json")));
const workerdModule = fromWrangler("workerd") as string | { default: string };
const workerd = typeof workerdModule === "string" ? workerdModule : workerdModule.default;
if (!existsSync(workerd)) throw new Error("workerd is not installed: run pnpm install");

const folder = mkdtempSync(join(tmpdir(), "mcp-cpu-"));
const port = await freePort();
writeFileSync(join(folder, "host.js"), HOST);
writeFileSync(join(folder, "app.js"), await bundle());
writeFileSync(join(folder, "env.json"), JSON.stringify(APP_ENV));
writeFileSync(join(folder, "config.capnp"), config(port));
const server = spawn(workerd, ["serve", "--experimental", join(folder, "config.capnp")], {
  stdio: ["ignore", "ignore", "inherit"],
});
const usage = usageReader(server.pid ?? 0);

const { headers, body } = mcpRequest(options.method);
async function send(isolate: string, path: "/mcp" | "/idle"): Promise<void> {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: "POST",
    headers: { ...headers, "x-isolate": isolate },
    body,
  });
  const text = await response.text();
  // An error answer costs other CPU time than the method, so it must never count as a sample.
  if (response.status !== 200 || text.includes('"error":')) {
    throw new Error(`${path} answered ${response.status}: ${text.slice(0, 300)}`);
  }
}

const samples = new Map<string, Usage[]>();
async function sample(phase: string, isolate: string, path: "/mcp" | "/idle"): Promise<void> {
  const before = await usage.read();
  await send(isolate, path);
  const after = await usage.read();
  const list = samples.get(phase) ?? [];
  list.push({ ms: after.ms - before.ms, instructions: after.instructions - before.instructions });
  samples.set(phase, list);
}

try {
  for (let attempt = 0; ; attempt++) {
    try {
      await send("host", "/idle");
      break;
    } catch (error) {
      if (attempt === 100) throw error;
      await new Promise((done) => setTimeout(done, 100));
    }
  }
  // Warm the host Worker and the connection, so that only the app's isolate is cold.
  for (let i = 0; i < 100; i++) await send("host", "/idle");
  for (let i = 0; i < Number(options.cold); i++) {
    await sample("module load", `cold-${i}`, "/idle");
    await send(`cold-${i}`, "/idle");
    await sample("first request", `cold-${i}`, "/mcp");
    await sample("second request", `cold-${i}`, "/mcp");
  }
  if (Number(options.warm) > 0) for (let i = 0; i < 1000; i++) await send("warm", "/mcp");
  for (let i = 0; i < Number(options.warm); i++) await sample("warm request", "warm", "/mcp");
  for (let i = 0; i < Number(options.warm); i++) await sample("harness alone", "warm", "/idle");

  const commit = execFileSync("git", ["-C", root, "describe", "--always", "--dirty"]);
  console.log(`${options.method}, ${root} at ${commit.toString().trim()}`);
  console.log(`${" ".repeat(24)}CPU ms: p50     p95     p99     max | M instructions, same order`);
  for (const [phase, list] of samples) {
    const ms = quantiles(list.map((entry) => entry.ms));
    const instructions = quantiles(list.map((entry) => entry.instructions));
    console.log(`${phase.padEnd(15)}n ${String(list.length).padStart(4)}${ms} |${instructions}`);
  }
} finally {
  usage.close();
  server.kill();
  rmSync(folder, { recursive: true, force: true });
}
