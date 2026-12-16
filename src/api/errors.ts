import { EVENT_WRITES_PER_DAY } from "../config";
import type { Messages } from "../i18n";
import {
  MAX_DURATION_MINUTES,
  MIN_DURATION_MINUTES,
  type AvailabilityProblem,
} from "../mcp-availability";
import { MAX_WINDOW_DAYS, type ListEventsProblem } from "../mcp-events";
import type { EventRefusal } from "../providers/event-write";
import { MAX_WRITE_SPAN_DAYS, type EventWriteProblem } from "../event-writes";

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
  conflict: 409,
  limit: 429,
  failed: 500,
  not_ready: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/** Why a sync control tool refused its arguments (`src/mcp-sync-control.ts`). */
export type SyncControlProblem = "syncArguments" | "pauseArguments" | "resumeArguments";

/** Why an operation refused its arguments. Each has a text that a model can read. */
export type Problem =
  | "noArguments"
  | ListEventsProblem
  | AvailabilityProblem
  | SyncControlProblem
  | EventWriteProblem;

/** The daily limit that refused a call, from `reserveToolCall`. */
export type LimitReached = "user" | "userRows" | "deployment" | "day";

/**
 * Why an event write met a state that does not allow it. A conflict changes nothing: the caller may
 * read again, wait, or use another `requestId`.
 * - "request_reused": the `requestId` belongs to an earlier call with other arguments;
 * - "request_running": the first call with this `requestId` still runs;
 * - "reconnect": the account needs a new connection;
 * - each refusal of the provider client (`EventRefusal`): the event may not change.
 */
export type ConflictReason = "request_reused" | "request_running" | "reconnect" | EventRefusal;

/**
 * Why a call of an operation did not answer, after the route admitted the request. A sync request
 * within a minute of the user's last one gets the limit "sync", with the seconds to wait. The
 * event writes add their own cases: a calendar not open for writes is forbidden, an event or
 * calendar that is not the user's is not found, the daily count of event writes is a limit, and a
 * provider that asks to wait gives the limit "provider" with its seconds.
 */
export type CallError =
  | { code: "invalid_arguments"; problem: Problem }
  | { code: "limit"; limit: LimitReached | "eventWrites" }
  | { code: "limit"; limit: "sync" | "provider"; retryAfterSeconds: number }
  | { code: "not_found"; what?: "event" | "calendar" }
  | { code: "forbidden"; reason: "calendarClosed" }
  | { code: "conflict"; reason: ConflictReason }
  | { code: "failed" };

/** The text of a refused or failed call, the same for MCP and REST. */
export function callErrorText(t: Messages["mcp"]["errors"], error: CallError): string {
  switch (error.code) {
    case "failed":
      return t.toolFailed;
    case "not_found":
      if (error.what === "event") return t.unknownEvent;
      if (error.what === "calendar") return t.unknownCalendar;
      return t.unknownRule;
    case "forbidden":
      return t.calendarClosed;
    case "conflict":
      return t.writeConflicts[error.reason];
    case "limit":
      if (error.limit === "sync") return t.syncThrottled(error.retryAfterSeconds);
      if (error.limit === "provider") return t.providerThrottled(error.retryAfterSeconds);
      return {
        user: t.dailyLimit,
        userRows: t.userRowLimit,
        deployment: t.deploymentLimit,
        day: t.dayChanged,
        eventWrites: t.eventWriteLimit(EVENT_WRITES_PER_DAY),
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
    case "syncArguments":
      return t.syncArguments;
    case "pauseArguments":
      return t.pauseArguments;
    case "resumeArguments":
      return t.resumeArguments;
    case "freeBusyArguments":
      return t.freeBusyArguments;
    case "freeTimeArguments":
      return t.freeTimeArguments;
    case "duration":
      return t.freeTimeDuration(MIN_DURATION_MINUTES, MAX_DURATION_MINUTES);
    case "workingHours":
      return t.freeTimeHours;
    case "createArguments":
      return t.createArguments;
    case "updateArguments":
      return t.updateArguments;
    case "deleteArguments":
      return t.deleteArguments;
    case "writeTimes":
      return t.writeTimes;
    case "writeSpan":
      return t.writeSpan(MAX_WRITE_SPAN_DAYS);
    case "noChanges":
      return t.noChanges;
  }
}
