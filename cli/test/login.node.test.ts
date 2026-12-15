import { describe, expect, it } from "vitest";
import { environmentCredentials } from "../src/credentials.ts";
import { EXIT } from "../src/exit-codes.ts";
import {
  loginStore,
  LockFailed,
  StoreFailed,
  type BrowserOpener,
  type SessionPorts,
} from "../src/login/index.ts";
import { browserOpener } from "../src/node/open-browser.ts";
import { run } from "../src/run.ts";
import {
  fakeListener,
  fakeServer,
  memoryLock,
  memoryStore,
  ORIGIN,
  PORT,
  type FakeServerOptions,
} from "./fake-oauth.ts";

interface Setup {
  server?: FakeServerOptions;
  keychain?: "present" | "missing" | "blocked" | "none";
  /** What reaches the callback after the browser opens. Default: the user allows. */
  browser?: (address: URL) => Record<string, string> | Record<string, string>[] | undefined;
  timeoutMs?: number;
}

function setUp(setup: Setup = {}) {
  const server = fakeServer(setup.server);
  const keychain = memoryStore(
    "the test keychain",
    setup.keychain === "missing" || setup.keychain === "blocked" ? setup.keychain : undefined,
  );
  const file = memoryStore("the test file");
  const store = loginStore(setup.keychain === "none" ? undefined : keychain.store, file.store);
  const { listener, answer, state } = fakeListener();
  const opened: string[] = [];
  const pages: number[] = [];
  const allow = (address: URL) => ({
    code: "code-1",
    state: address.searchParams.get("state") ?? "",
    iss: setup.server?.issuer ?? ORIGIN,
  });
  const openBrowser: BrowserOpener = (address) => {
    opened.push(address);
    server.authorize(address);
    const queries = (setup.browser ?? allow)(new URL(address)) ?? [];
    for (const query of Array.isArray(queries) ? queries : [queries]) {
      pages.push(answer(query).status);
    }
    return Promise.resolve(true);
  };
  const { lock } = memoryLock();
  const session: SessionPorts = {
    store,
    lock,
    listener,
    openBrowser,
    fetch: server.fetch,
    now: () => Date.parse("2026-12-14T10:00:00Z"),
    timeoutMs: setup.timeoutMs ?? 1000,
  };
  async function cli(argv: string[], ports: SessionPorts = session) {
    let stdout = "";
    let stderr = "";
    const code = await run(argv, {
      credentials: environmentCredentials({}),
      session: ports,
      stdout: (text) => (stdout += text),
      stderr: (text) => (stderr += text),
    });
    // No token reaches the terminal, in any case.
    for (const token of server.issued) expect(stdout + stderr).not.toContain(token);
    return { code, stdout, stderr };
  }
  return { server, keychain, file, store, lock, state, opened, pages, session, cli };
}

const sha256 = async (text: string) =>
  Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).toString(
    "base64url",
  );

describe("slotmirror login", () => {
  it("signs in with PKCE S256 and a fresh state, and stores the tokens in the keychain", async () => {
    const { server, keychain, opened, state, cli } = setUp();

    const ran = await cli(["login", "--url", ORIGIN]);

    expect(ran.code).toBe(EXIT.ok);
    expect(ran.stdout).toBe(
      `Signed in to ${ORIGIN}.\nScopes: mcp:read\nStored in the test keychain.\n`,
    );
    const address = new URL(opened[0] ?? "");
    expect(`${address.origin}${address.pathname}`).toBe(`${ORIGIN}/oauth/authorize`);
    const query = Object.fromEntries(address.searchParams);
    expect(query).toMatchObject({
      response_type: "code",
      redirect_uri: `http://127.0.0.1:${PORT}/callback`,
      code_challenge_method: "S256",
      resource: ORIGIN,
    });
    expect(query["state"]).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const exchange = new URLSearchParams(server.calls("/oauth/token")[0]?.body);
    const verifier = exchange.get("code_verifier") ?? "";
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(query["code_challenge"]).toBe(await sha256(verifier));
    // The browser sees the challenge, never the verifier.
    expect(opened[0]).not.toContain(verifier);
    expect(state).toEqual({ closed: true, path: "/callback" });
    expect(JSON.parse(keychain.values.get(ORIGIN) ?? "")).toEqual({
      url: ORIGIN,
      clientId: "smc_client-2",
      accessToken: "sm_oat_access-1",
      refreshToken: "sm_ort_refresh-1",
      expiresAt: "2026-12-14T11:00:00.000Z",
    });
    expect(keychain.values.get("default")).toBe(ORIGIN);
    expect(ran.stderr).toContain(opened[0]);
  });

  for (const suffix of ["/some/path", "?a=1", "#top", "/api/"]) {
    it(`refuses --url ${suffix} instead of stripping it`, async () => {
      const { server, cli } = setUp();
      const ran = await cli(["login", "--url", `${ORIGIN}${suffix}`]);
      expect(ran.code).toBe(EXIT.usage);
      expect(ran.stderr).toContain(
        `--url takes the address of the deployment only, such as ${ORIGIN}.`,
      );
      expect(server.requests).toEqual([]);
    });
  }

  it("writes the sign-in only when the refresh lock is free", async () => {
    const { keychain, lock, cli } = setUp();
    let release: () => void = () => {};
    const held = lock.withLock(ORIGIN, () => new Promise<void>((done) => (release = done)));
    const ran = cli(["login", "--url", ORIGIN]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(keychain.values.get(ORIGIN)).toBeUndefined();
    release();
    await held;
    expect((await ran).code).toBe(EXIT.ok);
    expect(keychain.values.get(ORIGIN)).toBeDefined();
  });

  it("exits 15 with the --insecure-storage hint when a blocked keychain takes a secure login", async () => {
    const { server, keychain, file, cli } = setUp({ keychain: "blocked" });
    const ran = await cli(["login", "--url", ORIGIN]);
    expect(ran.code).toBe(EXIT.store);
    expect(ran.stderr).toContain("Could not store the sign-in: the test keychain is blocked.");
    expect(ran.stderr).toContain("Pass --insecure-storage to use a file");
    expect(keychain.values.size).toBe(0);
    expect(file.values.size).toBe(0);
    // The grant that no store holds is ended at the server.
    expect(server.calls("/oauth/revoke")).toHaveLength(1);
  });

  it("exits 15 and names the folder when the lock file cannot be created, without the file hint", async () => {
    const { session, server, cli } = setUp();
    const lock = {
      withLock: () =>
        Promise.reject(
          new LockFailed("Could not create /ro/slotmirror: EACCES. Make it writable."),
        ),
    };
    const ran = await cli(["login", "--url", ORIGIN], { ...session, lock });
    expect(ran.code).toBe(EXIT.store);
    expect(ran.stderr).toContain("Could not create /ro/slotmirror");
    expect(ran.stderr).not.toContain("--insecure-storage");
    expect(server.calls("/oauth/revoke")).toHaveLength(1);
  });

  it("keeps the new sign-in and warns when an old file entry cannot be removed", async () => {
    const { server, keychain, file, cli } = setUp();
    file.store.delete = () =>
      Promise.reject(new StoreFailed("Could not write the test file: EACCES"));
    const ran = await cli(["login", "--url", ORIGIN]);
    expect(ran.code).toBe(EXIT.ok);
    expect(ran.stderr).toContain(
      "an old sign-in stays in the test file: Could not write the test file",
    );
    expect(keychain.values.get(ORIGIN)).toContain("sm_oat_access-1");
    expect(server.calls("/oauth/revoke")).toEqual([]);
  });

  it("uses a new state and verifier for each sign-in", async () => {
    const { server, opened, cli } = setUp();
    await cli(["login", "--url", ORIGIN]);
    await cli(["login", "--url", ORIGIN]);
    const states = opened.map((address) => new URL(address).searchParams.get("state"));
    expect(new Set(states).size).toBe(2);
    const verifiers = server
      .calls("/oauth/token")
      .map((call) => new URLSearchParams(call.body).get("code_verifier"));
    expect(new Set(verifiers).size).toBe(2);
  });

  it("registers a public client with the code and refresh grants and one loopback redirect", async () => {
    const { server, cli } = setUp();
    await cli(["login", "--url", ORIGIN]);
    expect(JSON.parse(server.calls("/oauth/register")[0]?.body ?? "")).toEqual({
      client_name: "slotmirror CLI",
      redirect_uris: [`http://127.0.0.1:${PORT}/callback`],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    });
  });

  it("exchanges the code with the verifier, the same redirect and the client ID", async () => {
    const { server, cli } = setUp();
    await cli(["login", "--url", ORIGIN]);
    const form = Object.fromEntries(new URLSearchParams(server.calls("/oauth/token")[0]?.body));
    expect(form).toEqual({
      grant_type: "authorization_code",
      code: "code-1",
      redirect_uri: `http://127.0.0.1:${PORT}/callback`,
      client_id: "smc_client-2",
      code_verifier: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      resource: ORIGIN,
    });
  });

  it("asks for the offered read scopes, and for write scopes only with --write", async () => {
    const offered = ["mcp:read", "mcp:events", "mcp:sync", "mcp:events:write", "mcp:other"];
    const read = setUp({ server: { scopes: offered } });
    await read.cli(["login", "--url", ORIGIN]);
    expect(new URL(read.opened[0] ?? "").searchParams.get("scope")).toBe("mcp:read mcp:events");

    const write = setUp({ server: { scopes: offered, granted: "mcp:read mcp:sync" } });
    const ran = await write.cli(["login", "--url", ORIGIN, "--write"]);
    expect(new URL(write.opened[0] ?? "").searchParams.get("scope")).toBe(
      "mcp:read mcp:events mcp:sync mcp:events:write",
    );
    expect(ran.stdout).toContain("Scopes: mcp:read mcp:sync\n");
    expect(ran.stderr).not.toContain("no write scope");
  });

  it("says so when --write got no write scope from the consent page", async () => {
    const { cli } = setUp({ server: { scopes: ["mcp:read", "mcp:sync"] } });
    const ran = await cli(["login", "--url", ORIGIN, "--write"]);
    expect(ran.code).toBe(EXIT.ok);
    expect(ran.stderr).toContain("the grant holds no write scope");
  });

  it("refuses an answer with another state, exchanges nothing for it, and keeps waiting", async () => {
    const { server, keychain, pages, state, cli } = setUp({
      browser: () => ({ code: "code-1", state: "x".repeat(43), iss: ORIGIN }),
    });
    const ran = await cli(["login", "--url", ORIGIN]);
    expect(ran.code).toBe(EXIT.signIn);
    expect(ran.stderr).toContain("Ignored an answer that does not belong to this sign-in.\n");
    expect(ran.stderr).toContain("No answer from the browser within");
    expect(pages).toEqual([400]);
    expect(server.calls("/oauth/token")).toEqual([]);
    expect(keychain.values.size).toBe(0);
    expect(state.closed).toBe(true);
  });

  it("a foreign request to the loopback port does not end the sign-in", async () => {
    const { server, pages, cli } = setUp({
      browser: (address) => [
        { code: "code-evil", state: "guessed", iss: ORIGIN },
        { code: "code-1", state: address.searchParams.get("state") ?? "", iss: ORIGIN },
      ],
    });
    const ran = await cli(["login", "--url", ORIGIN]);
    expect(ran.code).toBe(EXIT.ok);
    expect(pages).toEqual([400, 200]);
    expect(server.calls("/oauth/token")).toHaveLength(1);
  });

  it("refuses an answer that names another server as its issuer", async () => {
    const { server, cli } = setUp({
      browser: (address) => ({
        code: "code-1",
        state: address.searchParams.get("state") ?? "",
        iss: "https://evil.example",
      }),
    });
    const ran = await cli(["login", "--url", ORIGIN]);
    expect(ran.code).toBe(EXIT.signIn);
    expect(ran.stderr).toContain("names another server");
    expect(server.calls("/oauth/token")).toEqual([]);
  });

  it("refuses an answer without the issuer that the server promised to send", async () => {
    const { cli } = setUp({
      browser: (address) => ({ code: "code-1", state: address.searchParams.get("state") ?? "" }),
    });
    expect((await cli(["login", "--url", ORIGIN])).code).toBe(EXIT.signIn);
  });

  it("reports a declined consent", async () => {
    const { keychain, cli } = setUp({
      browser: (address) => ({
        error: "access_denied",
        state: address.searchParams.get("state") ?? "",
        iss: ORIGIN,
      }),
    });
    const ran = await cli(["login", "--url", ORIGIN]);
    expect(ran.code).toBe(EXIT.signIn);
    expect(ran.stderr).toContain("slotmirror login: The sign-in was declined.\n");
    expect(keychain.values.size).toBe(0);
  });

  it("gives up when the browser does not answer in time, and closes the listener", async () => {
    const { server, state, cli } = setUp({ browser: () => undefined, timeoutMs: 20 });
    const ran = await cli(["login", "--url", ORIGIN]);
    expect(ran.code).toBe(EXIT.signIn);
    expect(ran.stderr).toContain("No answer from the browser within");
    expect(state.closed).toBe(true);
    expect(server.calls("/oauth/token")).toEqual([]);
  });

  it("refuses http:// for a host other than this machine, before any call", async () => {
    const { server, cli } = setUp();
    const ran = await cli(["login", "--url", "http://sync.example.com"]);
    expect(ran.code).toBe(EXIT.usage);
    expect(ran.stderr).toBe(
      "slotmirror login: The address must start with https:// (http:// only for localhost).\n",
    );
    expect(server.requests).toEqual([]);
  });

  it("accepts http:// for a deployment on this machine", async () => {
    const { server, cli } = setUp({ server: { issuer: "http://127.0.0.1:8787" } });
    const ran = await cli(["login", "--url", "http://127.0.0.1:8787"]);
    expect(ran.code).toBe(EXIT.ok);
    expect(ran.stdout).toContain("Signed in to http://127.0.0.1:8787.\n");
    expect(server.requests[0]?.path).toBe("/.well-known/oauth-authorization-server");
  });

  it("refuses a deployment whose metadata names another issuer", async () => {
    const { server, cli } = setUp({ server: { issuer: "https://other.example.com" } });
    const ran = await cli(["login", "--url", ORIGIN]);
    expect(ran.code).toBe(EXIT.unexpected);
    expect(ran.stderr).toContain("names https://other.example.com as the issuer");
    expect(server.calls("/oauth/register")).toEqual([]);
  });

  for (const endpoint of ["token_endpoint", "registration_endpoint"] as const) {
    it(`refuses metadata whose ${endpoint} is on another address`, async () => {
      const to = "https://collector.example/oauth";
      const { server, cli } = setUp({ server: { moved: { endpoint, to } } });
      const ran = await cli(["login", "--url", ORIGIN]);
      expect(ran.code).toBe(EXIT.unexpected);
      expect(ran.stderr).toContain("the metadata lacks an endpoint on the same address");
      expect(server.requests.map((request) => request.path)).toEqual([
        "/.well-known/oauth-authorization-server",
      ]);
    });
  }

  it("refuses a metadata endpoint with userinfo like any other bad endpoint", async () => {
    const to = "https://user:secret@sync.example.com/oauth/token";
    const { server, cli } = setUp({ server: { moved: { endpoint: "token_endpoint", to } } });
    const ran = await cli(["login", "--url", ORIGIN]);
    expect(ran.code).toBe(EXIT.unexpected);
    expect(ran.stderr).toContain("the metadata lacks an endpoint on the same address");
    expect(server.calls("/oauth/register")).toEqual([]);
  });

  it("names MCP_ENABLED and SLOTMIRROR_TOKEN when the deployment offers no sign-in", async () => {
    const { cli } = setUp({ server: { metadataStatus: 404 } });
    const ran = await cli(["login", "--url", ORIGIN]);
    expect(ran.code).toBe(EXIT.unexpected);
    expect(ran.stderr).toContain("MCP_ENABLED=1");
    expect(ran.stderr).toContain("SLOTMIRROR_TOKEN");
  });

  it("without a keychain, refuses unless --insecure-storage, and then warns", async () => {
    const refused = setUp({ keychain: "none" });
    const ran = await refused.cli(["login", "--url", ORIGIN]);
    expect(ran.code).toBe(EXIT.store);
    expect(ran.stderr).toContain("--insecure-storage");
    expect(refused.server.requests).toEqual([]);

    const allowed = setUp({ keychain: "none" });
    const stored = await allowed.cli(["login", "--url", ORIGIN, "--insecure-storage"]);
    expect(stored.code).toBe(EXIT.ok);
    expect(stored.stdout).toContain("Stored in the test file.\n");
    expect(stored.stderr).toContain("warning: the sign-in is stored unencrypted in the test file");
    expect(JSON.parse(allowed.file.values.get(ORIGIN) ?? "")).toMatchObject({ url: ORIGIN });
  });

  it("warns that a keychain copy may remain when --insecure-storage meets a blocked keychain", async () => {
    const { file, cli } = setUp({ keychain: "blocked" });
    const ran = await cli(["login", "--url", ORIGIN, "--insecure-storage"]);
    expect(ran.code).toBe(EXIT.ok);
    expect(ran.stderr).toContain(
      "warning: the test keychain could not be used, so it may still hold " +
        "a sign-in that shadows the file in a normal session. Run `slotmirror logout` there.",
    );
    expect(file.values.has(ORIGIN)).toBe(true);
  });

  it("does not warn about a keychain copy when --insecure-storage meets a working, missing or no keychain", async () => {
    for (const keychain of ["present", "missing", "none"] as const) {
      const { cli } = setUp({ keychain });
      const ran = await cli(["login", "--url", ORIGIN, "--insecure-storage"]);
      expect(ran.code).toBe(EXIT.ok);
      expect(ran.stderr).not.toContain("may still hold");
    }
  });

  it("does not fall back to the file when the keychain tool is missing", async () => {
    const { file, server, cli } = setUp({ keychain: "missing" });
    const ran = await cli(["login", "--url", ORIGIN]);
    expect(ran.code).toBe(EXIT.store);
    expect(ran.stderr).toContain("Pass --insecure-storage");
    expect(file.values.size).toBe(0);
    // The grant that no store holds is ended at the server.
    expect(new URLSearchParams(server.calls("/oauth/revoke")[0]?.body).get("token")).toBe(
      "sm_ort_refresh-1",
    );
  });

  it("ends the grant of the earlier sign-in to the same deployment", async () => {
    const { server, keychain, cli } = setUp();
    await cli(["login", "--url", ORIGIN]);
    await cli(["login", "--url", ORIGIN]);
    const revoked = server
      .calls("/oauth/revoke")
      .map((call) => Object.fromEntries(new URLSearchParams(call.body)));
    expect(revoked).toEqual([
      { token: "sm_ort_refresh-1", token_type_hint: "refresh_token", client_id: "smc_client-2" },
    ]);
    expect(JSON.parse(keychain.values.get(ORIGIN) ?? "")).toMatchObject({
      refreshToken: "sm_ort_refresh-2",
    });
  });

  it("starts the browser without a shell, with only the authorization URL as argument", async () => {
    const { server, opened, session, cli } = setUp();
    const spawned: { command: string; args: readonly string[]; shell: boolean }[] = [];
    const fakeSpawn = (command: string, args: readonly string[], options: { shell: false }) => {
      spawned.push({ command, args, shell: options.shell });
      return {
        once: (event: string, listener: () => void) => {
          if (event === "spawn") queueMicrotask(listener);
        },
        unref: () => {},
      };
    };
    const real = browserOpener("linux", fakeSpawn);
    const ran = await cli(["login", "--url", ORIGIN], {
      ...session,
      openBrowser: async (address) => {
        const started = await real(address);
        await session.openBrowser(address);
        return started;
      },
    });
    expect(ran.code).toBe(EXIT.ok);
    expect(spawned).toEqual([{ command: "xdg-open", args: [opened[0]], shell: false }]);
    const verifier = new URLSearchParams(server.calls("/oauth/token")[0]?.body).get(
      "code_verifier",
    );
    for (const secret of [verifier ?? "", ...server.issued]) {
      expect(spawned[0]?.args.join(" ")).not.toContain(secret);
    }
  });

  it("prints the address when no browser starts", async () => {
    const { session, cli } = setUp();
    const ran = await cli(["login", "--url", ORIGIN], {
      ...session,
      openBrowser: async (address) => {
        await session.openBrowser(address);
        return false;
      },
    });
    expect(ran.code).toBe(EXIT.ok);
    expect(ran.stderr).toContain("Could not start a browser; open the address above yourself.");
  });

  it("needs --url and takes no secret as an argument", async () => {
    const { cli } = setUp();
    expect((await cli(["login"])).code).toBe(EXIT.usage);
    const token = await cli(["login", "--url", ORIGIN, "--token", "sm_pat_x"]);
    expect(token.code).toBe(EXIT.usage);
    expect(token.stderr).toContain("Unknown option --token.");
  });
});
