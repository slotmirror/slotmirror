import type { OptionSpecs, OptionValues } from "../args.ts";
import type { ErrorCode } from "../client/index.ts";
import { string, UsageError, type CommandContext } from "./command.ts";

/**
 * What to add when the API refuses a write. Each text holds for every cause of its code: a write
 * that a deployment does not offer answers 404, or 405 where the path also takes a read, and a
 * 404 is also the answer for a rule, calendar or event that is not the user's.
 */
export const SYNC_REFUSALS: Partial<Record<ErrorCode, string>> = {
  forbidden: "The token may not change the sync, or an admin turned the API off for members.",
  not_found:
    "This deployment may not offer sync control (it needs MCP_SYNC_WRITE_ENABLED=1), or the rule is not yours.",
  method_not_allowed:
    "This deployment does not offer sync control: its operator has not set MCP_SYNC_WRITE_ENABLED=1.",
};

export const EVENT_REFUSALS: Partial<Record<ErrorCode, string>> = {
  forbidden:
    "The token may not write events, or the calendar is not open for event writes (Calendars page).",
  not_found:
    "This deployment may not offer event writes (it needs MCP_EVENTS_WRITE_ENABLED=1), or the calendar or event is not yours.",
  method_not_allowed:
    "This deployment does not offer event writes: its operator has not set MCP_EVENTS_WRITE_ENABLED=1.",
};

export const REQUEST_ID_OPTION = {
  "request-id": {
    type: "string",
    value: "ID",
    description:
      "Key that makes a retry safe, 8 to 64 of A-Z a-z 0-9 _ -. Default: a new one, printed on stderr",
  },
} as const satisfies OptionSpecs;

/**
 * The request ID of a write: the one given, or a new UUID. A new one is printed before the call,
 * so that a retry after a lost answer can send the same ID and write nothing twice.
 */
export function requestIdOf(values: OptionValues, context: CommandContext): string {
  const given = string(values["request-id"]);
  if (given !== undefined) return given;
  const generated = crypto.randomUUID();
  context.notice(`request ID ${generated}. To retry this call, pass --request-id ${generated}.`);
  return generated;
}

/** The text of `--body-file`, without the one line break that ends a file. */
export async function bodyTextOf(
  values: OptionValues,
  context: CommandContext,
): Promise<string | undefined> {
  const text = string(values["body"]);
  const source = string(values["body-file"]);
  if (text !== undefined && source !== undefined) {
    throw new UsageError("Use --body or --body-file, not both.");
  }
  if (source === undefined) return text;
  return (await context.readText(source)).replace(/\r?\n$/, "");
}
