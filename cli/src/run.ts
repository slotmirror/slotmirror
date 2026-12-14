import { optionHelp, parseArgs, type OptionSpecs } from "./args.ts";
import {
  createClient,
  isErrorCode,
  isTokenText,
  type ApiError,
  type Fetch,
  type SlotmirrorClient,
} from "./client/index.ts";
import { COMMANDS, UsageError, type Command } from "./commands/index.ts";
import {
  CredentialError,
  TOKEN_VARIABLE,
  URL_VARIABLE,
  type Credentials,
  type CredentialStore,
} from "./credentials.ts";
import { EXIT, PROBLEM_EXIT } from "./exit-codes.ts";
import {
  isSessionCommand,
  runSession,
  SESSION_COMMANDS,
  type SessionPorts,
} from "./login/index.ts";
import { plain } from "./table.ts";
import { VERSION } from "./version.ts";

/**
 * The CLI without its Node entry: it takes the arguments and its ports, prints through them and
 * returns the exit code. The Workers test runtime runs it against the real Worker.
 */

export interface RunDependencies {
  credentials: CredentialStore;
  /** The transport of the client. Default: `globalThis.fetch`. */
  fetch?: Fetch;
  stdout(text: string): void;
  stderr(text: string): void;
  /** The text of a file, for `--body-file`. Without it, a command that needs a file exits 2. */
  readFile?(path: string): Promise<string>;
  /** The text of standard input, for `--body-file -`. */
  readStdin?(): Promise<string>;
  /** The ports of `login` and `logout`. Without them, both exit 2. */
  session?: SessionPorts;
}

const GLOBAL_OPTIONS: OptionSpecs = {
  json: { type: "boolean", description: "Print the answer of the REST API unchanged" },
  help: { type: "boolean", short: "h", description: "Show this help" },
  version: { type: "boolean", description: "Show the version" },
};

function usage(): string[] {
  const all = [...SESSION_COMMANDS, ...COMMANDS];
  const width = Math.max(...all.map((command) => command.name.length));
  return [
    "Usage: slotmirror <command> [options]",
    "",
    "Reads and, where the deployment offers it, changes a slotmirror deployment through its REST API.",
    "The commands that change something are marked (writes). They need a token that you allowed",
    "to write, and a deployment with the matching flag.",
    "",
    "Commands:",
    ...all.map((command) => `  ${command.name.padEnd(width)}  ${command.summary}`),
    "",
    "Options:",
    ...optionHelp(GLOBAL_OPTIONS),
    "",
    "Environment:",
    `  ${URL_VARIABLE}    Address of the deployment, for example https://sync.example.com`,
    `  ${TOKEN_VARIABLE}  Personal API token, from "API tokens" in slotmirror`,
    "",
    `Without ${TOKEN_VARIABLE}, the command uses the sign-in of \`slotmirror login\`.`,
    "",
    "Run `slotmirror <command> --help` for the options of a command.",
  ];
}

function commandUsage(command: Command): string[] {
  const own = Object.keys(command.options).length > 0;
  const positionals = command.positionals.map((name) => ` <${name}>`).join("");
  return [
    `Usage: slotmirror ${command.name}${positionals}${own ? " [options]" : ""} [--json]`,
    "",
    `${command.summary}.`,
    "",
    "Options:",
    ...optionHelp({ ...command.options, ...GLOBAL_OPTIONS }),
  ];
}

/** Lines for the terminal, each without control or invisible characters. */
const lines = (text: readonly string[]): string => `${text.map(plain).join("\n")}\n`;

const withNewline = (body: string): string => (body.endsWith("\n") ? body : `${body}\n`);

/** The text and exit code of an error. With `--json`, an API problem goes to stdout as sent. */
function report(
  error: ApiError,
  json: boolean,
  origin: string,
  credentials: Credentials,
  command: Command,
  deps: RunDependencies,
): number {
  switch (error.kind) {
    case "problem": {
      if (json) deps.stdout(withNewline(error.body));
      const wait =
        error.retryAfterSeconds === undefined ? "" : ` Try again in ${error.retryAfterSeconds} s.`;
      const { code, reason } = error.problem;
      const refusal = isErrorCode(code) ? command.refusals[code] : undefined;
      const hint =
        code === "unauthorized"
          ? credentials.source === "login"
            ? ` Run \`slotmirror login --url ${origin}\` again.`
            : ` Check ${TOKEN_VARIABLE}.`
          : refusal === undefined
            ? ""
            : ` ${refusal}`;
      const why = reason === undefined ? "" : ` (${plain(reason)})`;
      deps.stderr(`slotmirror: ${plain(error.problem.detail)}${why}${wait}${hint}\n`);
      return isErrorCode(code) ? PROBLEM_EXIT[code] : EXIT.unknownProblem;
    }
    case "network":
      deps.stderr(`slotmirror: no answer from ${origin}: ${plain(error.message)}\n`);
      return EXIT.network;
    case "redirect":
      deps.stderr(
        `slotmirror: ${origin} redirected to ${plain(error.location ?? "another address")}. ` +
          `Set ${URL_VARIABLE} to the address that answers.\n`,
      );
      return EXIT.unexpected;
    case "unexpected":
      deps.stderr(
        `slotmirror: ${origin} did not answer as the slotmirror REST API ` +
          `(HTTP ${error.status}, ${plain(error.contentType) || "no content type"}). ` +
          `Check ${URL_VARIABLE}.\n`,
      );
      return EXIT.unexpected;
  }
}

/** The command whose name, one word or more, starts the line. The longest name wins. */
function commandOf(argv: readonly string[]): { command: Command; rest: string[] } | undefined {
  let found: { command: Command; words: number } | undefined;
  for (const command of COMMANDS) {
    const words = command.name.split(" ");
    const matches = words.every((word, index) => argv[index] === word);
    if (matches && (!found || words.length > found.words)) found = { command, words: words.length };
  }
  return found && { command: found.command, rest: argv.slice(found.words) };
}

async function readSource(source: string, deps: RunDependencies): Promise<string> {
  const read = source === "-" ? deps.readStdin?.bind(deps) : deps.readFile?.bind(deps, source);
  if (!read) throw new UsageError("This command line cannot read a file or standard input.");
  try {
    return await read();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new UsageError(`Cannot read ${source === "-" ? "standard input" : source}: ${reason}`);
  }
}

export async function run(argv: readonly string[], deps: RunDependencies): Promise<number> {
  const [name] = argv;
  if (isSessionCommand(name)) return runSession(name, argv.slice(1), deps.session, deps);
  const matched = commandOf(argv);
  if (!matched) {
    const global = parseArgs(argv, GLOBAL_OPTIONS);
    if (global.ok && global.values["version"] && global.positionals.length === 0) {
      deps.stdout(`${VERSION}\n`);
      return EXIT.ok;
    }
    if (global.ok && global.values["help"] && global.positionals.length === 0) {
      deps.stdout(lines(usage()));
      return EXIT.ok;
    }
    const problem = name === undefined ? "" : `Unknown command "${plain(name)}".\n\n`;
    deps.stderr(`${problem}${lines(usage())}`);
    return EXIT.usage;
  }

  const { command } = matched;
  const parsed = parseArgs(matched.rest, { ...command.options, ...GLOBAL_OPTIONS });
  const expected = command.positionals.length;
  if (!parsed.ok || (!parsed.values["help"] && parsed.positionals.length !== expected)) {
    const message = parsed.ok
      ? parsed.positionals.length > expected
        ? `Unexpected argument "${plain(parsed.positionals[expected] ?? "")}".`
        : `Missing argument <${command.positionals[parsed.positionals.length]}>.`
      : plain(parsed.message);
    deps.stderr(
      `slotmirror ${command.name}: ${message} Run \`slotmirror ${command.name} --help\`.\n`,
    );
    return EXIT.usage;
  }
  if (parsed.values["help"]) {
    deps.stdout(lines(commandUsage(command)));
    return EXIT.ok;
  }
  if (parsed.values["version"]) {
    deps.stdout(`${VERSION}\n`);
    return EXIT.ok;
  }

  let credentials: Credentials;
  try {
    credentials = await deps.credentials.read();
  } catch (error) {
    if (!(error instanceof CredentialError)) throw error;
    deps.stderr(`slotmirror: ${plain(error.message)}\n`);
    return error.exitCode;
  }
  const { url, token } = credentials;
  const unreadable = credentials.keychainSkipped
    ? " The keychain could not be read in this session, so it may hold a sign-in that is not used."
    : "";
  if (!url) {
    deps.stderr(
      `slotmirror: set ${URL_VARIABLE} to the address of the deployment, or run ` +
        `\`slotmirror login --url <address>\`.${unreadable}\n`,
    );
    return EXIT.usage;
  }
  if (!token) {
    deps.stderr(
      `slotmirror: set ${TOKEN_VARIABLE} to a personal API token from "API tokens" in slotmirror, ` +
        `or run \`slotmirror login\`.${unreadable}\n`,
    );
    return PROBLEM_EXIT.unauthorized;
  }
  if (!isTokenText(token)) {
    // Never print the token: it would land in a terminal log.
    deps.stderr(
      `slotmirror: ${TOKEN_VARIABLE} holds a character that a token cannot hold, such as a ` +
        "space or a line break. Copy the token again.\n",
    );
    return PROBLEM_EXIT.unauthorized;
  }
  let client: SlotmirrorClient;
  try {
    client = createClient({
      baseUrl: url,
      token,
      userAgent: `slotmirror-cli/${VERSION}`,
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    });
  } catch (error) {
    deps.stderr(`slotmirror: ${URL_VARIABLE}: ${plain(String((error as Error).message))}\n`);
    return EXIT.usage;
  }

  const json = parsed.values["json"] === true;
  const outcome = await command.execute(client, parsed.values, {
    positionals: parsed.positionals,
    readText: (source) => readSource(source, deps),
    notice: (text) => deps.stderr(`slotmirror: ${plain(text)}\n`),
  });
  if (!outcome.ok && "usage" in outcome) {
    deps.stderr(
      `slotmirror ${command.name}: ${plain(outcome.usage)} Run \`slotmirror ${command.name} --help\`.\n`,
    );
    return EXIT.usage;
  }
  if (!outcome.ok) {
    return report(outcome.error, json, new URL(url).origin, credentials, command, deps);
  }
  if (json) {
    deps.stdout(withNewline(outcome.body));
    return EXIT.ok;
  }
  const output = outcome.output();
  deps.stdout(lines(output.lines));
  if (output.notes.length > 0) deps.stderr(lines(output.notes));
  return EXIT.ok;
}
