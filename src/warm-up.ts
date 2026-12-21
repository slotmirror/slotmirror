/**
 * Runs the shared parts of an `/mcp` request once while the isolate loads: routing, the message
 * schema, the setup check, the token check and Hono's pipeline. V8 compiles a function on its
 * first call and `zod` builds a parser on its first parse. In a new isolate the first request pays
 * for both, and the Free plan allows 10 ms of CPU per request. Module load has its own limit of 1 s.
 *
 * Module load allows no random values and no `Response` with a body, so a real request cannot run
 * here. Each step below uses made-up values, reads no binding and discards its result. The
 * permission check warms itself up, see `src/permissions.ts`.
 */
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { authenticate } from "./api";
import { app } from "./app";
import type { AppEnv } from "./app-env";
import { setupStatus } from "./config";
import { messageSchema } from "./mcp";
import { securityHeaders } from "./request-guard";

const ORIGIN = "https://warm-up.example";

const WARM_UP_ENV = {
  ALLOWED_EMAILS: "warm-up@example.com",
  ALLOWED_DOMAINS: "warm-up.example",
  PUBLIC_URL: ORIGIN,
  SESSION_SECRET: "warm-up",
  TOKEN_ENCRYPTION_KEY: btoa("w".repeat(32)),
} as Env;

/** An app with the shape of the real one: middleware, a mounted route, an answer without a body. */
function pipeline(): Hono<AppEnv> {
  const inner = new Hono<AppEnv>();
  // An app with its own error handler, as `/mcp` has, takes a separate path through Hono.
  inner.onError((_error, c) => c.body(null, 500));
  inner.use("*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    await next();
  });
  inner.get("/", bodyLimit({ maxSize: 1 }), (c) => c.body(null, 204));
  const outer = new Hono<AppEnv>();
  outer.use("*", securityHeaders);
  outer.route("/mcp", inner);
  return outer;
}

export async function warmUp(): Promise<void> {
  // The signature is wrong, so the check ends before it reads the database.
  const authorization = `Bearer sm_oat_e30.${"A".repeat(43)}`;
  const request = new Request(`${ORIGIN}/mcp`, { headers: { authorization } });
  app.router.match("POST", "/mcp");
  messageSchema.safeParse({ jsonrpc: "2.0", id: 1, method: "ping", params: {} });
  setupStatus(WARM_UP_ENV);
  await authenticate(request, WARM_UP_ENV);
  // Hono turns an error into an answer, so only the status shows that every step ran.
  const { status } = await pipeline().fetch(request, WARM_UP_ENV);
  if (status !== 204) throw new Error(`the warm-up pipeline answered ${status}`);
}
