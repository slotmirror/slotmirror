import { optionHelp, parseArgs, type OptionSpecs, type OptionValues } from "../args.ts";
import { apiBaseUrl, type Fetch } from "../client/index.ts";
import { TOKEN_VARIABLE } from "../credentials.ts";
import { EXIT } from "../exit-codes.ts";
import { plain } from "../table.ts";
import type { Found, LoginStore, StoredLogin } from "./login-store.ts";
import {
  authorizationUrl,
  codeChallenge,
  discover,
  exchangeCode,
  randomToken,
  registerClient,
  revokeToken,
  type OAuthFailure,
  type ServerMetadata,
  type TokenSet,
} from "./oauth.ts";
import {
  LockFailed,
  StoreFailed,
  StoreUnavailable,
  type BrowserOpener,
  type CallbackAnswer,
  type CallbackListener,
  type Lock,
} from "./ports.ts";

/**
 * `slotmirror login` and `slotmirror logout`. Login is the OAuth code flow of a native app
 * (RFC 8252): a listener on 127.0.0.1, the browser for the user's consent, PKCE and a state value.
 * The tokens go to the keychain and are never printed.
 */

export interface SessionPorts {
  store: LoginStore;
  /** The refresh lock of `stored-credentials.ts`: a write or delete of a sign-in holds it. */
  lock: Lock;
  listener: CallbackListener;
  openBrowser: BrowserOpener;
  /** The transport. Default: `globalThis.fetch`. */
  fetch?: Fetch;
  now?(): number;
  /** How long `login` waits for the browser, in milliseconds. Default: 5 minutes. */
  timeoutMs?: number;
}

export interface SessionOutput {
  stdout(text: string): void;
  stderr(text: string): void;
}

/** Long enough to sign in to slotmirror first; the server's consent page lasts 10 minutes. */
export const LOGIN_TIMEOUT_MS = 300_000;
export const CALLBACK_PATH = "/callback";

/** The scopes that only read, and those that change something. The CLI asks for no other scope. */
export const READ_SCOPES = ["mcp:read", "mcp:freebusy", "mcp:events"] as const;
export const WRITE_SCOPES = ["mcp:sync", "mcp:events:write"] as const;

const HELP: OptionSpecs = {
  help: { type: "boolean", short: "h", description: "Show this help" },
};

const LOGIN_OPTIONS: OptionSpecs = {
  url: { type: "string", value: "URL", description: "Address of the deployment. Required" },
  write: {
    type: "boolean",
    description: "Also ask for the write scopes that the deployment offers",
  },
  "insecure-storage": {
    type: "boolean",
    description: "Store the sign-in in a file readable only by you, not in the keychain",
  },
  ...HELP,
};

const LOGOUT_OPTIONS: OptionSpecs = {
  url: {
    type: "string",
    value: "URL",
    description: "Address of the deployment. Default: the last sign-in",
  },
  ...HELP,
};

export const SESSION_COMMANDS = [
  { name: "login", summary: "Sign in through the browser and store the sign-in in the keychain" },
  { name: "logout", summary: "End the stored sign-in and delete it" },
] as const;

type SessionName = (typeof SESSION_COMMANDS)[number]["name"];

export const isSessionCommand = (name: string | undefined): name is SessionName =>
  SESSION_COMMANDS.some((command) => command.name === name);

const PAGE_DONE =
  "<!doctype html><meta charset=utf-8><title>slotmirror</title>" +
  "<p>Signed in. You can close this tab and go back to the terminal.</p>";
const PAGE_FAILED =
  "<!doctype html><meta charset=utf-8><title>slotmirror</title>" +
  "<p>The sign-in did not finish. The terminal says why.</p>";
const PAGE_FOREIGN =
  "<!doctype html><meta charset=utf-8><title>slotmirror</title>" +
  "<p>This answer does not belong to the sign-in that runs in the terminal.</p>";
const PAGE_OVER =
  "<!doctype html><meta charset=utf-8><title>slotmirror</title>" +
  "<p>This sign-in is already over.</p>";

const minutes = (ms: number) => `${Math.round(ms / 60_000)} minute${ms === 60_000 ? "" : "s"}`;

/** The origin of a deployment address, with the address rules of the REST client. */
function originOf(url: string): string {
  return apiBaseUrl(url).origin;
}

/** A sign-in belongs to an origin. A path, query or fragment would be dropped without a word. */
function signInOrigin(url: string): string {
  const origin = originOf(url);
  const parsed = new URL(url);
  if (parsed.pathname !== "/" || parsed.search !== "" || parsed.hash !== "") {
    throw new Error(
      `--url takes the address of the deployment only, such as ${origin}. Remove the path, ` +
        "query and fragment.",
    );
  }
  return origin;
}

function describeFailure(origin: string, failure: OAuthFailure): { text: string; code: number } {
  switch (failure.kind) {
    case "network":
      return { text: `no answer from ${origin}: ${plain(failure.message)}`, code: EXIT.network };
    case "refused":
      return { text: `${origin} refused the call (${plain(failure.error)}).`, code: EXIT.signIn };
    case "unexpected":
      return {
        text: `${origin} ${plain(failure.detail)} (HTTP ${failure.status}).`,
        code: EXIT.unexpected,
      };
  }
}

function discoveryFailure(origin: string, failure: OAuthFailure): { text: string; code: number } {
  if (failure.kind === "unexpected" && failure.status === 404) {
    return {
      text:
        `${origin} offers no sign-in. The deployment must set MCP_ENABLED=1; or the address is ` +
        `not a slotmirror deployment. Without a browser sign-in, use ${TOKEN_VARIABLE}.`,
      code: EXIT.unexpected,
    };
  }
  return describeFailure(origin, failure);
}

type CallbackOutcome = { ok: true; code: string } | { ok: false; message: string };

/** The checks of a redirect back whose state matched (RFC 9207). */
function checkCallback(query: URLSearchParams, metadata: ServerMetadata): CallbackOutcome {
  const iss = query.get("iss");
  if ((metadata.issInResponse || iss !== null) && iss !== metadata.issuer) {
    return { ok: false, message: "The answer from the browser names another server." };
  }
  const error = query.get("error");
  if (error === "access_denied") return { ok: false, message: "The sign-in was declined." };
  if (error !== null) {
    return {
      ok: false,
      message: `The server refused the sign-in (${plain(error.slice(0, 100))}).`,
    };
  }
  const code = query.get("code");
  if (!code) return { ok: false, message: "The answer from the browser holds no code." };
  return { ok: true, code };
}

/** The scopes to ask for: the read scopes that the deployment offers, the write ones on request. */
export function requestedScopes(offered: readonly string[], write: boolean): string[] {
  const wanted: readonly string[] = write ? [...READ_SCOPES, ...WRITE_SCOPES] : READ_SCOPES;
  return wanted.filter((scope) => offered.includes(scope));
}

const storeProblem = (error: unknown): error is StoreFailed | StoreUnavailable =>
  error instanceof StoreFailed || error instanceof StoreUnavailable;

async function login(values: OptionValues, ports: SessionPorts, out: SessionOutput) {
  const fetch: Fetch = ports.fetch ?? ((request) => globalThis.fetch(request));
  const now = ports.now ?? Date.now;
  const timeoutMs = ports.timeoutMs ?? LOGIN_TIMEOUT_MS;
  const fail = (text: string, code: number) => {
    out.stderr(`slotmirror login: ${text}\n`);
    return code;
  };

  const url = typeof values["url"] === "string" ? values["url"] : undefined;
  if (!url) return fail("--url is required. Run `slotmirror login --help`.", EXIT.usage);
  let origin: string;
  try {
    origin = signInOrigin(url);
  } catch (error) {
    return fail(plain((error as Error).message), EXIT.usage);
  }
  const insecure = values["insecure-storage"] === true;
  if (!insecure && !ports.store.keychainName) {
    return fail(
      "This system has no keychain that slotmirror can use. Pass --insecure-storage to store " +
        `the sign-in in a file readable only by you, or set ${TOKEN_VARIABLE}.`,
      EXIT.store,
    );
  }

  const discovered = await discover(fetch, origin);
  if (!discovered.ok) {
    const { text, code } = discoveryFailure(origin, discovered.failure);
    return fail(text, code);
  }
  const metadata = discovered.value;
  const scopes = requestedScopes(metadata.scopes, values["write"] === true);

  let previous: Found | undefined;
  try {
    previous = await ports.store.read(origin);
  } catch (error) {
    // A damaged entry is replaced by this sign-in; a keychain that fails fails the write below.
    if (!storeProblem(error)) throw error;
  }

  const state = randomToken();
  const verifier = randomToken();
  const challenge = await codeChallenge(verifier);
  let settle: (outcome: CallbackOutcome | "timeout") => void = () => {};
  const settled = new Promise<CallbackOutcome | "timeout">((resolve) => (settle = resolve));
  let over = false;
  const onCallback = (query: URLSearchParams): CallbackAnswer => {
    if (over) return { status: 409, page: PAGE_OVER };
    // Any web page can send a request to the loopback port. Only an answer with this sign-in's
    // state (RFC 6749 10.12) may end the wait; others get a refusal and the wait goes on.
    if (query.get("state") !== state) {
      out.stderr("Ignored an answer that does not belong to this sign-in.\n");
      return { status: 400, page: PAGE_FOREIGN };
    }
    over = true;
    const outcome = checkCallback(query, metadata);
    settle(outcome);
    return outcome.ok ? { status: 200, page: PAGE_DONE } : { status: 400, page: PAGE_FAILED };
  };

  let server: { port: number; close(): Promise<void> };
  try {
    server = await ports.listener.listen(CALLBACK_PATH, onCallback);
  } catch (error) {
    return fail(
      `Could not listen on 127.0.0.1: ${plain((error as Error).message)}`,
      EXIT.unexpected,
    );
  }
  let tokens: TokenSet;
  let clientId: string;
  const redirectUri = `http://127.0.0.1:${server.port}${CALLBACK_PATH}`;
  try {
    const registered = await registerClient(fetch, metadata, redirectUri);
    if (!registered.ok) {
      const { text, code } = describeFailure(origin, registered.failure);
      return fail(`Could not register the CLI: ${text}`, code);
    }
    clientId = registered.value;
    const address = authorizationUrl(metadata, {
      clientId,
      redirectUri,
      challenge,
      state,
      scopes,
    });
    out.stderr(`Open this address in a browser to sign in to ${origin}:\n\n  ${address}\n\n`);
    const opened = await ports.openBrowser(address).catch(() => false);
    out.stderr(
      `${opened ? "" : "Could not start a browser; open the address above yourself. "}` +
        `Waiting up to ${minutes(timeoutMs)} for the browser.\n`,
    );
    const timer = setTimeout(() => settle("timeout"), timeoutMs);
    const outcome = await settled;
    clearTimeout(timer);
    over = true;
    if (outcome === "timeout") {
      return fail(
        `No answer from the browser within ${minutes(timeoutMs)}. Run \`slotmirror login\` again.`,
        EXIT.signIn,
      );
    }
    if (!outcome.ok) return fail(outcome.message, EXIT.signIn);
    const exchanged = await exchangeCode(
      fetch,
      metadata,
      { clientId, code: outcome.code, redirectUri, verifier },
      now,
    );
    if (!exchanged.ok) {
      const { text, code } = describeFailure(origin, exchanged.failure);
      return fail(`Could not finish the sign-in: ${text}`, code);
    }
    tokens = exchanged.value;
  } finally {
    await server.close();
  }

  const stored: StoredLogin = {
    url: origin,
    clientId,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: new Date(tokens.expiresAt).toISOString(),
  };
  let leftover: string | undefined;
  let keychainSkipped: boolean | undefined;
  try {
    // A refresh that runs now holds the lock. It ends first, and this write comes after it, so
    // that its older pair never replaces the new one.
    ({ leftover, keychainSkipped } = await ports.lock.withLock(origin, () =>
      ports.store.write(stored, { insecure, makeDefault: true }),
    ));
  } catch (error) {
    if (!storeProblem(error)) throw error;
    // A grant that no store holds is of no use; end it at the server.
    await revokeToken(fetch, metadata, stored);
    const hint =
      insecure || error instanceof LockFailed
        ? ""
        : ` Pass --insecure-storage to use a file, or set ${TOKEN_VARIABLE}.`;
    return fail(`Could not store the sign-in: ${plain(error.message)}${hint}`, EXIT.store);
  }
  // The earlier sign-in to this deployment is replaced; end its grant, so that grants do not pile
  // up against the server's limit of connected apps. A failure here changes nothing for the user.
  if (previous && previous.login.refreshToken !== stored.refreshToken) {
    await revokeToken(fetch, metadata, previous.login);
  }

  const where = insecure ? ports.store.fileName : (ports.store.keychainName ?? "");
  out.stdout(`Signed in to ${origin}.\n`);
  out.stdout(`Scopes: ${tokens.scopes.length > 0 ? tokens.scopes.join(" ") : "(none named)"}\n`);
  out.stdout(`Stored in ${where}.\n`);
  if (insecure) {
    out.stderr(`slotmirror: warning: the sign-in is stored unencrypted in ${where}.\n`);
  }
  if (leftover !== undefined) {
    out.stderr(
      `slotmirror: warning: an old sign-in stays in ${ports.store.fileName}: ${plain(leftover)}\n`,
    );
  }
  if (keychainSkipped) {
    out.stderr(
      `slotmirror: warning: ${ports.store.keychainName ?? "the keychain"} could not be used, so it ` +
        "may still hold a sign-in that shadows the file in a normal session. Run " +
        "`slotmirror logout` there.\n",
    );
  }
  const writes = tokens.scopes.some((scope) => (WRITE_SCOPES as readonly string[]).includes(scope));
  if (values["write"] === true && !writes) {
    out.stderr(
      "slotmirror: the grant holds no write scope. Tick the write boxes on the consent page, " +
        "and check that the deployment offers writes.\n",
    );
  }
  return EXIT.ok;
}

async function logout(values: OptionValues, ports: SessionPorts, out: SessionOutput) {
  const fetch: Fetch = ports.fetch ?? ((request) => globalThis.fetch(request));
  const fail = (text: string, code: number) => {
    out.stderr(`slotmirror logout: ${text}\n`);
    return code;
  };
  try {
    let origin: string | undefined;
    let keychainSkipped = false;
    // A keychain that could not be used may hold a sign-in that logout neither saw nor ended.
    // The command still exits 0, like a failed revocation: the file copy is gone, and a sign-in
    // that may not exist is no known failure.
    const warnSkipped = (skipped: boolean) => {
      if (!skipped) return;
      out.stderr(
        `slotmirror logout: warning: ${ports.store.keychainName ?? "the keychain"} could not be ` +
          "checked, so it may still hold a sign-in, which this command did not remove or end. Run " +
          "`slotmirror logout` in a normal session (a local desktop session, not SSH or a " +
          "restricted PowerShell) to remove it.\n",
      );
    };
    if (typeof values["url"] === "string") {
      try {
        origin = signInOrigin(values["url"]);
      } catch (error) {
        return fail(plain((error as Error).message), EXIT.usage);
      }
    } else {
      ({ origin, keychainSkipped } = await ports.store.defaultOrigin());
    }
    if (origin === undefined) {
      out.stdout("Not signed in.\n");
      warnSkipped(keychainSkipped);
      return EXIT.ok;
    }
    const target = origin;
    // A refresh that runs now holds the lock, and could write its pair back after the delete.
    await ports.lock.withLock(target, async () => {
      let found: Found | undefined;
      try {
        found = await ports.store.read(target);
      } catch (error) {
        // A damaged entry cannot be revoked, but it can be deleted.
        if (!(error instanceof StoreFailed)) throw error;
      }
      if (found) {
        const metadata = await discover(fetch, target);
        const revoked = metadata.ok
          ? await revokeToken(fetch, metadata.value, found.login)
          : metadata;
        if (!revoked.ok) {
          const reason =
            revoked.failure.kind === "unexpected" && revoked.failure.status === 0
              ? "the deployment offers no revocation"
              : describeFailure(target, revoked.failure).text;
          out.stderr(
            `slotmirror logout: could not end the grant at the server: ${reason} It ends by ` +
              'itself within 90 days; you can end it now under "API tokens" in slotmirror.\n',
          );
        }
      }
      const { deleted, keychainSkipped: skipped } = await ports.store.delete(target);
      out.stdout(deleted ? `Signed out of ${target}.\n` : `Not signed in to ${target}.\n`);
      warnSkipped(skipped);
    });
    return EXIT.ok;
  } catch (error) {
    if (!storeProblem(error)) throw error;
    return fail(plain(error.message), EXIT.store);
  }
}

function usage(name: SessionName, options: OptionSpecs): string {
  const summary = SESSION_COMMANDS.find((command) => command.name === name)?.summary ?? "";
  const lines =
    name === "login"
      ? [
          "Usage: slotmirror login --url URL [--write] [--insecure-storage]",
          "",
          `${summary}.`,
          "Opens the consent page of the deployment in the browser and waits for its answer on",
          "127.0.0.1. The consent page decides which scopes the sign-in gets. Without a browser,",
          `for example over SSH, set ${TOKEN_VARIABLE} instead.`,
        ]
      : [
          "Usage: slotmirror logout [--url URL]",
          "",
          `${summary}.`,
          "Ends the grant at the deployment, then deletes the sign-in from the keychain and the",
          "credentials file.",
        ];
  return [...lines, "", "Options:", ...optionHelp(options)].map(plain).join("\n") + "\n";
}

/** Runs `login` or `logout`. Without ports (the Workers test runtime), both exit with 2. */
export async function runSession(
  name: SessionName,
  argv: readonly string[],
  ports: SessionPorts | undefined,
  out: SessionOutput,
): Promise<number> {
  const options = name === "login" ? LOGIN_OPTIONS : LOGOUT_OPTIONS;
  const parsed = parseArgs(argv, options);
  if (!parsed.ok || parsed.positionals.length > 0) {
    const message = parsed.ok
      ? `Unexpected argument "${plain(parsed.positionals[0] ?? "")}".`
      : plain(parsed.message);
    out.stderr(`slotmirror ${name}: ${message} Run \`slotmirror ${name} --help\`.\n`);
    return EXIT.usage;
  }
  if (parsed.values["help"]) {
    out.stdout(usage(name, options));
    return EXIT.ok;
  }
  if (!ports) {
    out.stderr(`slotmirror ${name}: this command line cannot sign in.\n`);
    return EXIT.usage;
  }
  return name === "login" ? login(parsed.values, ports, out) : logout(parsed.values, ports, out);
}
