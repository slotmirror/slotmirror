import type { OptionSpecs, OptionValues } from "../args.ts";
import type { ApiError, ErrorCode, Result, SlotmirrorClient } from "../client/index.ts";

/** What a command prints for an answer: the table on stdout, notes about the answer on stderr. */
export interface Output {
  lines: string[];
  notes: string[];
}

/** What a command may use besides the client: its positional arguments and the ports of the CLI. */
export interface CommandContext {
  positionals: readonly string[];
  /** The text of a file, or of standard input for `-`. Rejects with a message for the user. */
  readText(source: string): Promise<string>;
  /** A line for stderr, printed before the call: it must reach the user even if the call fails. */
  notice(text: string): void;
}

/** A wrong command line that only the command can see. The CLI prints it and exits with 2. */
export class UsageError extends Error {}

interface CommandSpec<T> {
  name: string;
  summary: string;
  /** The positional arguments by name, for example `["rule-id"]`. All are required. */
  positionals?: readonly string[];
  options?: OptionSpecs;
  /** What to add to the API's text when it refuses the call with this code. */
  refusals?: Partial<Record<ErrorCode, string>>;
  call(client: SlotmirrorClient, values: OptionValues, context: CommandContext): Promise<Result<T>>;
  render(data: T): Output;
}

export type Outcome =
  | { ok: true; body: string; output(): Output }
  | { ok: false; error: ApiError }
  | { ok: false; usage: string };

/** A command with the type of its answer hidden, so that the commands fit in one list. */
export interface Command {
  name: string;
  summary: string;
  positionals: readonly string[];
  options: OptionSpecs;
  refusals: Partial<Record<ErrorCode, string>>;
  execute(
    client: SlotmirrorClient,
    values: OptionValues,
    context: CommandContext,
  ): Promise<Outcome>;
}

export function defineCommand<T>(spec: CommandSpec<T>): Command {
  return {
    name: spec.name,
    summary: spec.summary,
    positionals: spec.positionals ?? [],
    options: spec.options ?? {},
    refusals: spec.refusals ?? {},
    async execute(client, values, context) {
      let result: Result<T>;
      try {
        result = await spec.call(client, values, context);
      } catch (error) {
        if (error instanceof UsageError) return { ok: false, usage: error.message };
        throw error;
      }
      if (!result.ok) return result;
      return { ok: true, body: result.body, output: () => spec.render(result.data) };
    },
  };
}

export const string = (value: OptionValues[string]): string | undefined =>
  typeof value === "string" ? value : undefined;

export const list = (value: OptionValues[string]): string[] | undefined =>
  Array.isArray(value) ? value : undefined;

/** The note for an answer that lists only the first items. */
export function truncatedNote(truncated: boolean, count: number, what: string): string[] {
  return truncated ? [`The answer lists the first ${count} ${what}; more exist.`] : [];
}
