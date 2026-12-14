import { optionHelp, parseArgs, type OptionSpecs } from "./args.ts";
import {
  createClient,
  isErrorCode,
  isTokenText,
  type ApiError,
  type Fetch,
  type SlotmirrorClient,
} from "./client/index.ts";
import { COMMANDS, type Command } from "./commands/index.ts";
import { TOKEN_VARIABLE, URL_VARIABLE, type CredentialStore } from "./credentials.ts";
import { EXIT, PROBLEM_EXIT } from "./exit-codes.ts";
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
}

const GLOBAL_OPTIONS: OptionSpecs = {
  json: { type: "boolean", description: "Print the answer of the REST API unchanged" },
  help: { type: "boolean", short: "h", description: "Show this help" },
  version: { type: "boolean", description: "Show the version" },
};

function usage(): string[] {
  const width = Math.max(...COMMANDS.map((command) => command.name.length));
  return [
    "Usage: slotmirror <command> [options]",
    "",
    "Reads a slotmirror deployment through its REST API. Nothing is changed.",
    "",
    "Commands:",
    ...COMMANDS.map((command) => `  ${command.name.padEnd(width)}  ${command.summary}`),
    "",
    "Options:",
    ...optionHelp(GLOBAL_OPTIONS),
    "",
    "Environment:",
    `  ${URL_VARIABLE}    Address of the deployment, for example https://sync.example.com`,
    `  ${TOKEN_VARIABLE}  Personal API token, from "API tokens" in slotmirror`,
    "",
    "Run `slotmirror <command> --help` for the options of a command.",
  ];
}

function commandUsage(command: Command): string[] {
  const own = Object.keys(command.options).length > 0;
  return [
    `Usage: slotmirror ${command.name}${own ? " [options]" : ""} [--json]`,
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
  command: Command,
  deps: RunDependencies,
): number {
  switch (error.kind) {
    case "problem": {
      if (json) deps.stdout(withNewline(error.body));
      const wait =
        error.retryAfterSeconds === undefined ? "" : ` Try again in ${error.retryAfterSeconds} s.`;
      const { code } = error.problem;
      const refusal = isErrorCode(code) ? command.refusals[code] : undefined;
      const hint =
        code === "unauthorized"
          ? ` Check ${TOKEN_VARIABLE}.`
          : refusal === undefined
            ? ""
            : ` ${refusal}`;
      deps.stderr(`slotmirror: ${plain(error.problem.detail)}${wait}${hint}\n`);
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

export async function run(argv: readonly string[], deps: RunDependencies): Promise<number> {
  const [name, ...rest] = argv;
  const command = COMMANDS.find((candidate) => candidate.name === name);
  if (!command) {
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

  const parsed = parseArgs(rest, { ...command.options, ...GLOBAL_OPTIONS });
  if (!parsed.ok || parsed.positionals.length > 0) {
    const message = parsed.ok
      ? `Unexpected argument "${plain(parsed.positionals[0] ?? "")}".`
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

  const { url, token } = await deps.credentials.read();
  if (!url) {
    deps.stderr(`slotmirror: set ${URL_VARIABLE} to the address of the deployment.\n`);
    return EXIT.usage;
  }
  if (!token) {
    deps.stderr(
      `slotmirror: set ${TOKEN_VARIABLE} to a personal API token from "API tokens" in slotmirror.\n`,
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
  const outcome = await command.execute(client, parsed.values);
  if (!outcome.ok) return report(outcome.error, json, new URL(url).origin, command, deps);
  if (json) {
    deps.stdout(withNewline(outcome.body));
    return EXIT.ok;
  }
  const output = outcome.output();
  deps.stdout(lines(output.lines));
  if (output.notes.length > 0) deps.stderr(lines(output.notes));
  return EXIT.ok;
}
