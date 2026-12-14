import type * as z from "zod/mini";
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
import outputSchemas from "../mcp-output-schemas.json";
import type { Action } from "../permissions";
import {
  accountsAnswer,
  calendarsAnswer,
  eventsAnswer,
  freeBusyAnswer,
  freeTimeAnswer,
  readAccounts,
  readCalendars,
  readRules,
  readSyncStatus,
  rulesAnswer,
  statusAnswer,
} from "../read-model";
import type { CurrentUser } from "../users";
import type { Problem } from "./errors";

/**
 * The operations of the API, each once. MCP builds `tools/list` and dispatches `tools/call` from
 * this list, REST its routes below `/api/v1`, and the OpenAPI document its paths. Every operation
 * reads; none writes.
 *
 * Each handler calls a view function. The field allowlist of each answer stays in
 * `src/read-model.ts`, and no handler holds SQL.
 */

export type OperationName = keyof Messages["mcp"]["tools"];

/**
 * Where an operation reads:
 * - "d1": only the deployment's database;
 * - "account-read": the calendars at the providers, through each account's `AccountSync`.
 */
export type DataSource = "d1" | "account-read";

export type OperationRun = (
  env: Env,
  user: CurrentUser,
) => Promise<{ data: object } | { problem: Problem }>;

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

export interface Operation {
  /** Also the key of the title and description in `mcp.titles` and `mcp.tools` of `src/i18n/`. */
  name: OperationName;
  /** The REST resource below `/api/v1`, read with GET. Its query parameters are the arguments. */
  path: `/${string}`;
  /** The permission that the user and the credential must both have. */
  permission: Action;
  source: DataSource;
  /** JSON Schema of the arguments, as served. Parsing uses the `zod/mini` schema in `prepare`. */
  inputSchema: InputSchema;
  /** The strict answer shape in `src/read-model.ts`. */
  output: z.ZodMiniType;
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
    prepare: withoutInput((env, user) => readCalendars(env.DB, user.id)),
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
    prepare: (args) => {
      const parsed = parseListEventsInput(args ?? {});
      if ("problem" in parsed) return parsed;
      return {
        run: async (env, user) => {
          const result = await listEvents(env, user.id, parsed.ok);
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
];
