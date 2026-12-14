import type { OptionSpecs, OptionValues } from "../args.ts";
import type { ApiError, ErrorCode, Result, SlotmirrorClient } from "../client/index.ts";

/** What a command prints for an answer: the table on stdout, notes about the answer on stderr. */
export interface Output {
  lines: string[];
  notes: string[];
}

interface CommandSpec<T> {
  name: string;
  summary: string;
  options?: OptionSpecs;
  /** What to add to the API's text when it refuses the call with this code. */
  refusals?: Partial<Record<ErrorCode, string>>;
  call(client: SlotmirrorClient, values: OptionValues): Promise<Result<T>>;
  render(data: T): Output;
}

export type Outcome = { ok: true; body: string; output(): Output } | { ok: false; error: ApiError };

/** A command with the type of its answer hidden, so that the commands fit in one list. */
export interface Command {
  name: string;
  summary: string;
  options: OptionSpecs;
  refusals: Partial<Record<ErrorCode, string>>;
  execute(client: SlotmirrorClient, values: OptionValues): Promise<Outcome>;
}

export function defineCommand<T>(spec: CommandSpec<T>): Command {
  return {
    name: spec.name,
    summary: spec.summary,
    options: spec.options ?? {},
    refusals: spec.refusals ?? {},
    async execute(client, values) {
      const result = await spec.call(client, values);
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
