import { describe, expect, it } from "vitest";
import { CredentialError, credentialsInOrder, environmentCredentials } from "../src/credentials.ts";
import { EXIT, PROBLEM_EXIT } from "../src/exit-codes.ts";
import {
  loginStore,
  StoreFailed,
  storedLoginCredentials,
  type StoredLogin,
} from "../src/login/index.ts";
import { run } from "../src/run.ts";
import { fakeListener, fakeServer, memoryLock, memoryStore, ORIGIN } from "./fake-oauth.ts";
import { jsonAnswer, problemAnswer } from "./fake-fetch.ts";

const NOW = Date.parse("2026-12-14T10:00:00Z");

const login = (overrides: Partial<StoredLogin> = {}): StoredLogin => ({
  url: ORIGIN,
  clientId: "smc_cli",
  accessToken: "sm_oat_stored",
  refreshToken: "sm_ort_stored",
  expiresAt: new Date(NOW + 3_600_000).toISOString(),
  ...overrides,
});

function setUp(
  options: { insecure?: boolean; keychain?: "unavailable" | "missing" | "none" } = {},
) {
  const server = fakeServer();
  const keychain = memoryStore(
    "the test keychain",
    options.keychain === "unavailable"
      ? "blocked"
      : options.keychain === "missing"
        ? "missing"
        : undefined,
  );
  const file = memoryStore("the test file");
  const store = loginStore(options.keychain === "none" ? undefined : keychain.store, file.store);
  const { lock, held } = memoryLock();
  const warnings: string[] = [];
  let now = NOW;
  const stored = storedLoginCredentials({
    store,
    lock,
    fetch: server.fetch,
    now: () => now,
    warn: (text) => warnings.push(text),
  });
  async function save(value: StoredLogin, makeDefault = true) {
    await store.write(value, { insecure: options.insecure === true, makeDefault });
  }
  /** The server knows this refresh token as the live one of the client. */
  const serverKnows = (value: StoredLogin) => server.live.set(value.clientId, value.refreshToken);
  return {
    server,
    keychain,
    file,
    store,
    lock,
    held,
    warnings,
    stored,
    save,
    serverKnows,
    setNow: (value: number) => (now = value),
  };
}

const refreshes = (server: ReturnType<typeof fakeServer>) =>
  server.calls("/oauth/token").map((call) => Object.fromEntries(new URLSearchParams(call.body)));

describe("the order of credentials", () => {
  it("takes SLOTMIRROR_URL and SLOTMIRROR_TOKEN first and never reads the store", async () => {
    const { keychain, stored, save } = setUp();
    await save(login());
    const before = keychain.reads();
    const env = { SLOTMIRROR_URL: "https://env.example.com", SLOTMIRROR_TOKEN: "sm_pat_env" };
    const credentials = await credentialsInOrder(environmentCredentials(env), stored).read();
    expect(credentials).toEqual({
      url: "https://env.example.com",
      token: "sm_pat_env",
      source: "environment",
    });
    expect(keychain.reads()).toBe(before);
  });

  it("without a token, uses the sign-in of SLOTMIRROR_URL's origin", async () => {
    const { stored, save } = setUp();
    await save(login({ url: "https://other.example.com" }));
    await save(login(), false);
    const env = { SLOTMIRROR_URL: `${ORIGIN}/` };
    const credentials = await credentialsInOrder(environmentCredentials(env), stored).read();
    expect(credentials).toEqual({ url: ORIGIN, token: "sm_oat_stored", source: "login" });
  });

  it("without any variable, uses the sign-in of the last login", async () => {
    const { stored, save } = setUp();
    await save(login());
    const credentials = await credentialsInOrder(environmentCredentials({}), stored).read();
    expect(credentials).toEqual({ url: ORIGIN, token: "sm_oat_stored", source: "login" });
  });

  it("without a sign-in, keeps SLOTMIRROR_URL so that the command names the missing token", async () => {
    const { stored } = setUp();
    const env = { SLOTMIRROR_URL: ORIGIN };
    expect(await credentialsInOrder(environmentCredentials(env), stored).read()).toEqual({
      url: ORIGIN,
    });
  });
});

describe("a stored sign-in", () => {
  it("uses an access token with more than 60 s left without a call", async () => {
    const { server, stored, save, setNow } = setUp();
    await save(login());
    setNow(NOW + 3_600_000 - 61_000);
    expect(await stored(ORIGIN)).toMatchObject({ token: "sm_oat_stored" });
    expect(server.requests).toEqual([]);
  });

  it("refreshes under the lock, sends the refresh token once and stores the rotated pair", async () => {
    const { server, keychain, held, stored, save, serverKnows, setNow } = setUp();
    const old = login();
    await save(old);
    serverKnows(old);
    setNow(NOW + 3_600_000 - 59_000);

    expect(await stored(ORIGIN)).toEqual({
      url: ORIGIN,
      token: "sm_oat_access-1",
      source: "login",
    });
    expect(held).toEqual([ORIGIN]);
    expect(refreshes(server)).toEqual([
      {
        grant_type: "refresh_token",
        refresh_token: "sm_ort_stored",
        client_id: "smc_cli",
        resource: ORIGIN,
      },
    ]);
    expect(JSON.parse(keychain.values.get(ORIGIN) ?? "")).toEqual({
      ...old,
      accessToken: "sm_oat_access-1",
      refreshToken: "sm_ort_refresh-1",
      expiresAt: new Date(NOW + 3_600_000 - 59_000 + 3_600_000).toISOString(),
    });
  });

  it("keeps the refreshed pair and warns when an old file entry cannot be removed", async () => {
    const { server, keychain, file, warnings, stored, save, serverKnows, setNow } = setUp();
    const old = login();
    await save(old);
    serverKnows(old);
    setNow(NOW + 3_600_000 - 59_000);
    file.store.delete = () => Promise.reject(new StoreFailed("Could not write the test file"));

    expect(await stored(ORIGIN)).toMatchObject({ token: "sm_oat_access-1" });
    expect(keychain.values.get(ORIGIN)).toContain("sm_ort_refresh-1");
    expect(warnings).toEqual([
      `warning: an old copy of the sign-in for ${ORIGIN} stays: Could not write the test file`,
    ]);
    expect(server.calls("/oauth/token")).toHaveLength(1);
  });

  it("strips control characters from the warning about an old file entry", async () => {
    const { warnings, file, stored, save, serverKnows, setNow } = setUp();
    const old = login();
    await save(old);
    serverKnows(old);
    setNow(NOW + 3_600_000 - 59_000);
    file.store.delete = () => Promise.reject(new StoreFailed("Could not write\u001b[31m the file"));

    await stored(ORIGIN);
    expect(warnings).toEqual([
      `warning: an old copy of the sign-in for ${ORIGIN} stays: Could not write [31m the file`,
    ]);
  });

  it("refreshes once when two commands find the token expiring at the same time", async () => {
    const { server, stored, save, serverKnows, setNow } = setUp();
    const old = login();
    await save(old);
    serverKnows(old);
    setNow(NOW + 3_600_000);

    const both = await Promise.all([stored(ORIGIN), stored(ORIGIN)]);

    expect(both.map((credentials) => credentials.token)).toEqual([
      "sm_oat_access-1",
      "sm_oat_access-1",
    ]);
    expect(refreshes(server)).toHaveLength(1);
  });

  it("uses the pair that another process stored when its own refresh is refused", async () => {
    const { server, store, save } = setUp();
    await save(login());
    // Another process, which did not respect the lock, rotated the pair just now.
    const original = server.fetch;
    server.live.set("smc_cli", "sm_ort_elsewhere");
    const theirs = login({
      accessToken: "sm_oat_theirs",
      refreshToken: "sm_ort_theirs",
      expiresAt: new Date(NOW + 7_200_000).toISOString(),
    });
    const racing = storedLoginCredentials({
      store,
      lock: { withLock: (_key, task) => task() },
      fetch: async (request) => {
        const answer = await original(request);
        if (new URL(request.url).pathname === "/oauth/token") await save(theirs, false);
        return answer;
      },
      now: () => NOW + 3_600_000,
      warn: () => {},
    });
    expect(await racing(ORIGIN)).toMatchObject({ token: "sm_oat_theirs" });
  });

  it("asks for a new login when the refresh is refused and the store holds nothing newer", async () => {
    const { stored, save, setNow } = setUp();
    await save(login());
    setNow(NOW + 3_600_000);
    const error = await stored(ORIGIN).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(CredentialError);
    expect((error as CredentialError).exitCode).toBe(PROBLEM_EXIT.unauthorized);
    expect((error as CredentialError).message).toBe(
      `The sign-in to ${ORIGIN} ended or was revoked (invalid_grant). ` +
        `Run \`slotmirror login --url ${ORIGIN}\` again.`,
    );
  });

  it("warns each time it reads a sign-in from the credentials file", async () => {
    const { warnings, stored, save } = setUp({ insecure: true });
    await save(login());
    await stored(ORIGIN);
    await stored(undefined);
    expect(warnings).toEqual([
      `warning: the sign-in for ${ORIGIN} is stored unencrypted in the test file (login --insecure-storage).`,
      `warning: the sign-in for ${ORIGIN} is stored unencrypted in the test file (login --insecure-storage).`,
    ]);
  });

  it("reports a damaged entry as a store problem", async () => {
    const { keychain, stored } = setUp();
    keychain.values.set(ORIGIN, "{not json");
    const error = (await stored(ORIGIN).catch((caught: unknown) => caught)) as CredentialError;
    expect(error.exitCode).toBe(EXIT.store);
    expect(error.message).toContain("is damaged");
  });
});

describe("a command under a keychain that cannot be used", () => {
  async function command(setup: ReturnType<typeof setUp>, env: Record<string, string>) {
    let stderr = "";
    const code = await run(["accounts"], {
      credentials: credentialsInOrder(environmentCredentials(env), setup.stored),
      stdout: () => {},
      stderr: (text) => (stderr += text),
    });
    return { code, stderr };
  }
  const NOTE = "The keychain could not be read in this session";

  it("says so when it finds no sign-in in the file either", async () => {
    const withoutUrl = await command(setUp({ keychain: "unavailable" }), {});
    expect(withoutUrl.code).toBe(EXIT.usage);
    expect(withoutUrl.stderr).toContain(NOTE);
    const withUrl = await command(setUp({ keychain: "unavailable" }), { SLOTMIRROR_URL: ORIGIN });
    expect(withUrl.code).toBe(PROBLEM_EXIT.unauthorized);
    expect(withUrl.stderr).toContain(NOTE);
  });

  it("stays silent on a system without a keychain, and under a keychain that works", async () => {
    for (const keychain of ["none", undefined] as const) {
      const setup = setUp(keychain ? { keychain } : {});
      expect((await command(setup, {})).stderr).not.toContain(NOTE);
      expect((await command(setup, { SLOTMIRROR_URL: ORIGIN })).stderr).not.toContain(NOTE);
    }
  });

  it("stays silent when the keychain program is missing, because no sign-in can be there", async () => {
    const setup = setUp({ keychain: "missing" });
    expect((await command(setup, {})).stderr).not.toContain(NOTE);
    expect((await command(setup, { SLOTMIRROR_URL: ORIGIN })).stderr).not.toContain(NOTE);
  });

  it("uses the sign-in of the file without a note", async () => {
    const setup = setUp({ keychain: "unavailable", insecure: true });
    await setup.save(login());
    const ran = await command(setup, {});
    expect(ran.stderr).not.toContain(NOTE);
  });
});

describe("a command with a stored sign-in", () => {
  async function command(argv: string[], answer: Response) {
    const { stored, save } = setUp();
    await save(login());
    const seen: Request[] = [];
    let stdout = "";
    let stderr = "";
    const code = await run(argv, {
      credentials: credentialsInOrder(environmentCredentials({}), stored),
      fetch: async (request) => {
        seen.push(request);
        return answer;
      },
      stdout: (text) => (stdout += text),
      stderr: (text) => (stderr += text),
    });
    expect(stdout + stderr).not.toContain("sm_oat_stored");
    return { code, stderr, seen };
  }

  it("calls the API of the stored deployment with the stored access token", async () => {
    const ran = await command(
      ["accounts", "--json"],
      jsonAnswer('{"accounts":[],"truncated":false}'),
    );
    expect(ran.code).toBe(EXIT.ok);
    expect(ran.seen[0]?.url).toBe(`${ORIGIN}/api/v1/accounts`);
    expect(ran.seen[0]?.headers.get("authorization")).toBe("Bearer sm_oat_stored");
  });

  it("names `slotmirror login`, not SLOTMIRROR_TOKEN, when the API refuses the token", async () => {
    const ran = await command(["accounts"], problemAnswer("unauthorized", 401, "Invalid token."));
    expect(ran.code).toBe(PROBLEM_EXIT.unauthorized);
    expect(ran.stderr).toBe(
      `slotmirror: Invalid token. Run \`slotmirror login --url ${ORIGIN}\` again.\n`,
    );
  });
});

describe("slotmirror logout", () => {
  async function logout(argv: string[], setup: ReturnType<typeof setUp>) {
    let stdout = "";
    let stderr = "";
    const code = await run(["logout", ...argv], {
      credentials: environmentCredentials({}),
      session: {
        store: setup.store,
        lock: setup.lock,
        listener: fakeListener().listener,
        openBrowser: () => Promise.resolve(false),
        fetch: setup.server.fetch,
      },
      stdout: (text) => (stdout += text),
      stderr: (text) => (stderr += text),
    });
    return { code, stdout, stderr };
  }

  it("ends the grant at the server and deletes the sign-in and the default", async () => {
    const setup = setUp();
    await setup.save(login());
    const ran = await logout([], setup);
    expect(ran).toEqual({ code: EXIT.ok, stdout: `Signed out of ${ORIGIN}.\n`, stderr: "" });
    const revoked = setup.server.calls("/oauth/revoke")[0];
    expect(Object.fromEntries(new URLSearchParams(revoked?.body))).toEqual({
      token: "sm_ort_stored",
      token_type_hint: "refresh_token",
      client_id: "smc_cli",
    });
    expect([...setup.keychain.values.keys()]).toEqual([]);
    expect(await logout([], setup)).toMatchObject({ code: EXIT.ok, stdout: "Not signed in.\n" });
  });

  describe("under a keychain that cannot be used", () => {
    const WARNING =
      "slotmirror logout: warning: the test keychain could not be checked, so it may still hold " +
      "a sign-in, which this command did not remove or end. Run `slotmirror logout` in a normal " +
      "session";

    it("deletes the file copy, exits 0 and tells that the keychain was not checked", async () => {
      const setup = setUp({ keychain: "unavailable", insecure: true });
      await setup.save(login());
      const ran = await logout([], setup);
      expect(ran.code).toBe(EXIT.ok);
      expect(ran.stdout).toBe(`Signed out of ${ORIGIN}.\n`);
      expect(ran.stderr).toContain(WARNING);
      expect([...setup.file.values.keys()]).toEqual([]);
    });

    it("warns also when there is nothing else to delete, with and without --url", async () => {
      const bare = await logout([], setUp({ keychain: "unavailable" }));
      expect(bare).toMatchObject({ code: EXIT.ok, stdout: "Not signed in.\n" });
      expect(bare.stderr).toContain(WARNING);
      const named = await logout(["--url", ORIGIN], setUp({ keychain: "unavailable" }));
      expect(named).toMatchObject({ code: EXIT.ok, stdout: `Not signed in to ${ORIGIN}.\n` });
      expect(named.stderr).toContain(WARNING);
    });

    it("stays silent when the keychain program is missing", async () => {
      for (const argv of [[], ["--url", ORIGIN]]) {
        const ran = await logout(argv, setUp({ keychain: "missing", insecure: true }));
        expect(ran.code).toBe(EXIT.ok);
        expect(ran.stderr).toBe("");
      }
    });

    it("stays silent for a system without a keychain, and stays idempotent", async () => {
      const setup = setUp({ keychain: "none", insecure: true });
      expect(await logout([], setup)).toEqual({
        code: EXIT.ok,
        stdout: "Not signed in.\n",
        stderr: "",
      });
      expect(await logout(["--url", ORIGIN], setup)).toEqual({
        code: EXIT.ok,
        stdout: `Not signed in to ${ORIGIN}.\n`,
        stderr: "",
      });
    });
  });

  it("deletes only when the refresh lock is free", async () => {
    const setup = setUp();
    await setup.save(login());
    let release: () => void = () => {};
    const held = setup.lock.withLock(ORIGIN, () => new Promise<void>((done) => (release = done)));
    const ran = logout([], setup);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(setup.keychain.values.get(ORIGIN)).toBeDefined();
    release();
    await held;
    expect((await ran).code).toBe(EXIT.ok);
    expect(setup.keychain.values.size).toBe(0);
  });

  for (const suffix of ["/some/path", "?a=1", "#top"]) {
    it(`refuses --url ${suffix} and deletes nothing`, async () => {
      const setup = setUp();
      await setup.save(login());
      const ran = await logout(["--url", `${ORIGIN}${suffix}`], setup);
      expect(ran.code).toBe(EXIT.usage);
      expect(ran.stderr).toContain(
        `--url takes the address of the deployment only, such as ${ORIGIN}.`,
      );
      expect(setup.server.requests).toEqual([]);
      expect(setup.keychain.values.has(ORIGIN)).toBe(true);
    });
  }

  it("accepts a trailing slash in --url", async () => {
    const setup = setUp();
    await setup.save(login());
    const ran = await logout(["--url", `${ORIGIN}/`], setup);
    expect(ran).toMatchObject({ code: EXIT.ok, stdout: `Signed out of ${ORIGIN}.\n` });
  });

  it("deletes the sign-in from the credentials file too", async () => {
    const setup = setUp({ insecure: true });
    await setup.save(login());
    expect((await logout(["--url", ORIGIN], setup)).stdout).toBe(`Signed out of ${ORIGIN}.\n`);
    expect([...setup.file.values.keys()]).toEqual([]);
  });

  it("deletes the sign-in even if the server cannot end the grant, and says so", async () => {
    const setup = setUp();
    await setup.save(login());
    const offline = {
      ...setup,
      server: { ...setup.server, fetch: () => Promise.reject(new Error("offline")) },
    };
    const ran = await logout([], offline);
    expect(ran.code).toBe(EXIT.ok);
    expect(ran.stdout).toBe(`Signed out of ${ORIGIN}.\n`);
    expect(ran.stderr).toContain("could not end the grant at the server");
    expect(ran.stderr).toContain('"API tokens"');
    expect(setup.keychain.values.size).toBe(0);
  });
});
