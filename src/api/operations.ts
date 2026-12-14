import type * as z from "zod/mini";
import { mcpEventsWriteEnabled } from "../config";
import {
  CREATE_EVENT_INPUT_SCHEMA,
  createEvent,
  DELETE_EVENT_INPUT_SCHEMA,
  deleteEvent,
  parseCreateEventInput,
  parseDeleteEventInput,
  parseUpdateEventInput,
  UPDATE_EVENT_INPUT_SCHEMA,
  updateEvent,
} from "../event-writes";
import type { Messages } from "../i18n";
import {
  findFreeTime,
  FREE_BUSY_INPUT_SCHEMA,
  FREE_TIME_INPUT_SCHEMA,
  getFreeBusy,
  parseFreeBusyInput,
  parseFreeTimeInput,
} from "../mcp-availability";
import { LIST_EVENTS_INPUT_SCHEMA, listEvents, parseListEventsInput } from "../mcp-events";
import eventWriteSchemas from "../mcp-event-write-schemas.json";
import outputSchemas from "../mcp-output-schemas.json";
import {
  parsePauseRuleInput,
  parseResumeRuleInput,
  parseTriggerSyncInput,
  PAUSE_RULE_INPUT_SCHEMA,
  pauseRule,
  RESUME_RULE_INPUT_SCHEMA,
  resumeRule,
  TRIGGER_SYNC_INPUT_SCHEMA,
  triggerSync,
} from "../mcp-sync-control";
import type { Action } from "../permissions";
import {
  accountsAnswer,
  calendarsAnswer,
  calendarsAnswerWithEventsWrite,
  createEventAnswer,
  deleteEventAnswer,
  eventsAnswer,
  eventsAnswerWithIds,
  freeBusyAnswer,
  freeTimeAnswer,
  pauseRuleAnswer,
  readAccounts,
  readCalendars,
  readRules,
  readSyncStatus,
  resumeRuleAnswer,
  rulesAnswer,
  statusAnswer,
  syncRequestAnswer,
  updateEventAnswer,
} from "../read-model";
import type { CurrentUser } from "../users";
import type { CallError, Problem } from "./errors";

/**
 * The operations of the API, each once. MCP builds `tools/list` and dispatches `tools/call` from
 * this list, REST its routes below `/api/v1`, and the OpenAPI document its paths. An operation
 * reads, unless it names a `write`: the sync control operations start syncs and pause or resume
 * rules, and exist only with MCP_SYNC_WRITE_ENABLED=1; the event writes create, change and delete
 * events, and exist only with MCP_EVENTS_WRITE_ENABLED=1.
 *
 * Each handler calls a view function, a function of `src/rule-control.ts` or one of
 * `src/event-writes.ts`. The field allowlist of each answer stays in `src/read-model.ts`, and no
 * handler holds SQL.
 */

export type OperationName = keyof Messages["mcp"]["tools"];

/**
 * Where an operation reads:
 * - "d1": only the deployment's database;
 * - "account-read": the calendars at the providers, through each account's `AccountSync`;
 * - "account-write": the deployment's database and the queues of the accounts' `AccountSync`,
 *   which change the calendars at the providers later, in their alarms;
 * - "event-write": one calendar at its provider, at once, through the account's `AccountSync`.
 */
export type DataSource = "d1" | "account-read" | "account-write" | "event-write";

export type OperationRun = (
  env: Env,
  user: CurrentUser,
) => Promise<{ data: object } | { problem: Problem } | { error: CallError }>;

/**
 * The JSON Schema of an operation's arguments. Each argument is a string, an integer, a boolean or
 * a list of strings, so that REST can take it as a query parameter of the same name.
 */
export interface InputSchema {
  type: "object";
  properties: Readonly<Record<string, { type: "string" | "integer" | "boolean" | "array" }>>;
  /** Arguments without a default. Every other argument may be left out. */
  required?: readonly string[];
  additionalProperties: false;
}

/**
 * What a writing operation does, for the MCP tool annotations and the HTTP method. Its path
 * parameters and a JSON body are the arguments.
 */
export interface WriteEffect {
  /** It can remove blocks that slotmirror wrote, or events of the user. */
  destructive: boolean;
  /** A second call with the same arguments changes nothing more. */
  idempotent: boolean;
  /** The HTTP method of the REST route. Default: POST. */
  method?: "POST" | "PATCH" | "DELETE";
}

export interface Operation {
  /** Also the key of the title and description in `mcp.titles` and `mcp.tools` of `src/i18n/`. */
  name: OperationName;
  /**
   * The REST resource below `/api/v1`. A read takes GET, with the arguments as query parameters.
   * A write takes POST; a `{name}` segment is the argument of that name.
   */
  path: `/${string}`;
  /** The permission that the user and the credential must both have. */
  permission: Action;
  /**
   * A permission that the user's role must have as well, without the credential: the one that
   * guards the same change on the web pages.
   */
  roleAlsoNeeds?: Action;
  /** Present if the operation writes. */
  write?: WriteEffect;
  source: DataSource;
  /** JSON Schema of the arguments, as served. Parsing uses the `zod/mini` schema in `prepare`. */
  inputSchema: InputSchema;
  /** The strict answer shape in `src/read-model.ts`. */
  output: z.ZodMiniType;
  /**
   * The answer shape and its JSON Schema while the deployment offers event writes, if they differ:
   * `list_events` then names the `eventId` of each event that a write may address, and
   * `list_calendars` says which calendars are open for writes.
   */
  withEventWrites?: { output: z.ZodMiniType; outputSchema: object };
  /**
   * JSON Schema 2020-12 of `output`, as served. The file is static, because `z.toJSONSchema` adds
   * 10 KB gzip and CPU to every isolate. A test fails if the file and the shapes differ.
   */
  outputSchema: object;
  /** Check the arguments before the call counts toward any limit; then return the handler. */
  prepare(args: unknown): { problem: Problem } | { run: OperationRun };
}

const NO_INPUT: InputSchema = { type: "object", properties: {}, additionalProperties: false };

/** An operation without arguments. Any argument, also an empty list, is refused. */
function withoutInput(
  read: (env: Env, user: CurrentUser) => Promise<object>,
): Operation["prepare"] {
  return (args) =>
    typeof args !== "object" || args === null || Array.isArray(args) || Object.keys(args).length > 0
      ? { problem: "noArguments" }
      : { run: async (env, user) => ({ data: await read(env, user) }) };
}

/** The operations in a fixed order: the order of `tools/list`. */
export const OPERATIONS: readonly Operation[] = [
  {
    name: "list_accounts",
    path: "/accounts",
    permission: "mcp:read",
    source: "d1",
    inputSchema: NO_INPUT,
    output: accountsAnswer,
    outputSchema: outputSchemas.list_accounts,
    prepare: withoutInput((env, user) => readAccounts(env.DB, user.id)),
  },
  {
    name: "list_calendars",
    path: "/calendars",
    permission: "mcp:read",
    source: "d1",
    inputSchema: NO_INPUT,
    output: calendarsAnswer,
    outputSchema: outputSchemas.list_calendars,
    withEventWrites: {
      output: calendarsAnswerWithEventsWrite,
      outputSchema: eventWriteSchemas.list_calendars_with_events_write,
    },
    prepare: withoutInput((env, user) =>
      readCalendars(env.DB, user.id, mcpEventsWriteEnabled(env)),
    ),
  },
  {
    name: "list_rules",
    path: "/rules",
    permission: "mcp:read",
    source: "d1",
    inputSchema: NO_INPUT,
    output: rulesAnswer,
    outputSchema: outputSchemas.list_rules,
    prepare: withoutInput((env, user) => readRules(env, user.id)),
  },
  {
    name: "get_sync_status",
    path: "/status",
    permission: "mcp:read",
    source: "d1",
    inputSchema: NO_INPUT,
    output: statusAnswer,
    outputSchema: outputSchemas.get_sync_status,
    prepare: withoutInput((env, user) => readSyncStatus(env.DB, user.id)),
  },
  {
    name: "list_events",
    path: "/events",
    permission: "events:read",
    source: "account-read",
    inputSchema: LIST_EVENTS_INPUT_SCHEMA,
    output: eventsAnswer,
    outputSchema: outputSchemas.list_events,
    withEventWrites: {
      output: eventsAnswerWithIds,
      outputSchema: eventWriteSchemas.list_events_with_ids,
    },
    prepare: (args) => {
      const parsed = parseListEventsInput(args ?? {});
      if ("problem" in parsed) return parsed;
      return {
        run: async (env, user) => {
          const withIds = mcpEventsWriteEnabled(env);
          const result = await listEvents(env, user.id, parsed.ok, Date.now(), withIds);
          return "problem" in result ? result : { data: result.ok };
        },
      };
    },
  },
  {
    name: "get_free_busy",
    path: "/freebusy",
    permission: "freebusy:read",
    source: "account-read",
    inputSchema: FREE_BUSY_INPUT_SCHEMA,
    output: freeBusyAnswer,
    outputSchema: outputSchemas.get_free_busy,
    prepare: (args) => {
      const parsed = parseFreeBusyInput(args ?? {});
      if ("problem" in parsed) return parsed;
      return {
        run: async (env, user) => {
          const result = await getFreeBusy(env, user.id, parsed.ok);
          return "problem" in result ? result : { data: result.ok };
        },
      };
    },
  },
  {
    name: "find_free_time",
    path: "/free-time",
    permission: "freebusy:read",
    source: "account-read",
    inputSchema: FREE_TIME_INPUT_SCHEMA,
    output: freeTimeAnswer,
    outputSchema: outputSchemas.find_free_time,
    prepare: (args) => {
      const parsed = parseFreeTimeInput(args ?? {});
      if ("problem" in parsed) return parsed;
      return {
        run: async (env, user) => {
          const result = await findFreeTime(env, user.id, parsed.ok);
          return "problem" in result ? result : { data: result.ok };
        },
      };
    },
  },
  {
    name: "trigger_sync",
    path: "/sync",
    permission: "sync:write",
    roleAlsoNeeds: "rules:write",
    source: "account-write",
    write: { destructive: false, idempotent: false },
    inputSchema: TRIGGER_SYNC_INPUT_SCHEMA,
    output: syncRequestAnswer,
    outputSchema: outputSchemas.trigger_sync,
    prepare: (args) => {
      const parsed = parseTriggerSyncInput(args);
      return "problem" in parsed
        ? parsed
        : { run: (env, user) => triggerSync(env, user, parsed.ok) };
    },
  },
  {
    name: "pause_rule",
    path: "/rules/{ruleId}/pause",
    permission: "sync:write",
    roleAlsoNeeds: "rules:write",
    source: "account-write",
    write: { destructive: true, idempotent: true },
    inputSchema: PAUSE_RULE_INPUT_SCHEMA,
    output: pauseRuleAnswer,
    outputSchema: outputSchemas.pause_rule,
    prepare: (args) => {
      const parsed = parsePauseRuleInput(args);
      return "problem" in parsed ? parsed : { run: (env, user) => pauseRule(env, user, parsed.ok) };
    },
  },
  {
    name: "resume_rule",
    path: "/rules/{ruleId}/resume",
    permission: "sync:write",
    roleAlsoNeeds: "rules:write",
    source: "account-write",
    write: { destructive: false, idempotent: true },
    inputSchema: RESUME_RULE_INPUT_SCHEMA,
    output: resumeRuleAnswer,
    outputSchema: outputSchemas.resume_rule,
    prepare: (args) => {
      const parsed = parseResumeRuleInput(args);
      return "problem" in parsed
        ? parsed
        : { run: (env, user) => resumeRule(env, user, parsed.ok) };
    },
  },
  {
    name: "create_event",
    path: "/events",
    permission: "events:write",
    source: "event-write",
    write: { destructive: false, idempotent: false, method: "POST" },
    inputSchema: CREATE_EVENT_INPUT_SCHEMA,
    output: createEventAnswer,
    outputSchema: eventWriteSchemas.create_event,
    prepare: (args) => {
      const parsed = parseCreateEventInput(args);
      if ("problem" in parsed) return parsed;
      return { run: (env, user) => createEvent(env, user, parsed.ok) };
    },
  },
  {
    name: "update_event",
    path: "/events/{eventId}",
    permission: "events:write",
    source: "event-write",
    write: { destructive: false, idempotent: true, method: "PATCH" },
    inputSchema: UPDATE_EVENT_INPUT_SCHEMA,
    output: updateEventAnswer,
    outputSchema: eventWriteSchemas.update_event,
    prepare: (args) => {
      const parsed = parseUpdateEventInput(args);
      if ("problem" in parsed) return parsed;
      return { run: (env, user) => updateEvent(env, user, parsed.ok) };
    },
  },
  {
    name: "delete_event",
    path: "/events/{eventId}",
    permission: "events:write",
    source: "event-write",
    write: { destructive: true, idempotent: true, method: "DELETE" },
    inputSchema: DELETE_EVENT_INPUT_SCHEMA,
    output: deleteEventAnswer,
    outputSchema: eventWriteSchemas.delete_event,
    prepare: (args) => {
      const parsed = parseDeleteEventInput(args);
      if ("problem" in parsed) return parsed;
      return { run: (env, user) => deleteEvent(env, user, parsed.ok) };
    },
  },
];
