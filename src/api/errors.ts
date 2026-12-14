import type { Messages } from "../i18n";
import {
  MAX_DURATION_MINUTES,
  MIN_DURATION_MINUTES,
  type AvailabilityProblem,
} from "../mcp-availability";
import { MAX_WINDOW_DAYS, type ListEventsProblem } from "../mcp-events";

/**
 * The error catalog of the API, shared by MCP and REST. A code names why a call did not answer;
 * REST sends it with its HTTP status in an `application/problem+json` body, MCP sends the same
 * text as a tool error or a JSON-RPC error. Codes are part of the contract: add codes, never
 * rename one.
 *
 * A calendar that a tool could not read is no error of the call: the answer names it in
 * `errors` with `reconnect`, `throttled`, `gone` or `failed` (`eventReadError` in
 * `src/read-model.ts`), and the other calendars are complete.
 */
export const ERROR_STATUS = {
  invalid_arguments: 400,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  method_not_allowed: 405,
  limit: 429,
  failed: 500,
  not_ready: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/** Why an operation refused its arguments. Each has a text that a model can read. */
export type Problem = "noArguments" | ListEventsProblem | AvailabilityProblem;

/** The daily limit that refused a call, from `reserveToolCall`. */
export type LimitReached = "user" | "userRows" | "deployment" | "day";

/** Why a call of an operation did not answer, after the route admitted the request. */
export type CallError =
  | { code: "invalid_arguments"; problem: Problem }
  | { code: "limit"; limit: LimitReached }
  | { code: "failed" };

/** The text of a refused or failed call, the same for MCP and REST. */
export function callErrorText(t: Messages["mcp"]["errors"], error: CallError): string {
  switch (error.code) {
    case "failed":
      return t.toolFailed;
    case "limit":
      return {
        user: t.dailyLimit,
        userRows: t.userRowLimit,
        deployment: t.deploymentLimit,
        day: t.dayChanged,
      }[error.limit];
    case "invalid_arguments":
      return problemText(t, error.problem);
  }
}

function problemText(t: Messages["mcp"]["errors"], problem: Problem): string {
  switch (problem) {
    case "noArguments":
      return t.unexpectedArguments;
    case "arguments":
      return t.eventArguments;
    case "time":
      return t.eventTime;
    case "zone":
      return t.eventZone;
    case "window":
      return t.eventWindow(MAX_WINDOW_DAYS);
    case "freeBusyArguments":
      return t.freeBusyArguments;
    case "freeTimeArguments":
      return t.freeTimeArguments;
    case "duration":
      return t.freeTimeDuration(MIN_DURATION_MINUTES, MAX_DURATION_MINUTES);
    case "workingHours":
      return t.freeTimeHours;
  }
}
