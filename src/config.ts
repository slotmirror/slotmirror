import * as z from "zod/mini";
import { policyAdmitsAnyone, policyFromEnv } from "./access";
import { ALL_WEEKDAYS, END_OF_DAY, TIME_OF_DAY } from "./sync/working-hours";

/** Longest buffer before or after a block, in minutes. */
export const MAX_BUFFER_MINUTES = 240;

/**
 * Prefix of a `passCategories` source that names a source calendar, not a category: the row
 * matches every event of a rule whose source calendar has the slotmirror calendar ID after the
 * prefix. It is never the remote ID, which for Google is often an email address. Google events
 * have no names, only `color:<id>`, so the prefix cannot meet a real category of a Google source.
 */
export const PASS_CALENDAR_PREFIX = "calendar:";

/** The `passCategories` source that matches every event from a source calendar. */
export function passCalendarKey(calendarId: string): string {
  return `${PASS_CALENDAR_PREFIX}${calendarId}`;
}

/**
 * True if a direction takes rows for a whole source calendar (`calendar:<ID>`). Only from Google
 * to Outlook: there each row picks its source from a list, which can hold the calendars too.
 * Outlook names are typed, so a name can start with the prefix, and between two Google calendars
 * the panel shows colour boxes only. In every other direction such a `from` is a category name.
 */
export function canPassCalendar(source: string, target: string): boolean {
  return source === "google" && target === "microsoft";
}

const bufferMinutes = z._default(z.int().check(z.minimum(0), z.maximum(MAX_BUFFER_MINUTES)), 0);

/** Options of one sync rule (source calendar -> target calendar). Stored as JSON in `rules.options`. */
const ruleOptionsFields = z.object({
  /**
   * How much of each source event reaches the target: "busy" (default), "title",
   * "title_location" or "full" (adds the body). A rule has one direction, so each direction has
   * its own level. Events the source marks private never get more than "busy", unless
   * `copyPrivateTitles` lets their title pass.
   */
  detailLevel: z._default(z.enum(["busy", "title", "title_location", "full"]), "busy"),
  /**
   * Copy the title of an event that the source marks private, at a detail level that copies
   * titles. Its location and body still stay out, and its copy stays private in the target, so
   * that only the calendar owner and people allowed to see private events read the title. Off by
   * default: a title can tell what a private event is about.
   */
  copyPrivateTitles: z._default(z.boolean(), false),
  /** Subject of blocks at detail level "busy", and the fallback for events without a title. */
  blockTitle: z._default(z.string().check(z.trim(), z.minLength(1), z.maxLength(255)), "Busy"),
  /** How many days ahead to mirror. The window moves forward every day. */
  daysAhead: z._default(z.int().check(z.minimum(1), z.maximum(365)), 90),
  /**
   * Skip all-day events. A stored value always wins, so that a change of this default leaves rules
   * with the field alone. An all-day event that shows as free stays out through `skipFree`.
   */
  skipAllDay: z._default(z.boolean(), false),
  /** Skip events that do not block time (Graph `showAs: free`, Google `transparency: transparent`). */
  skipFree: z._default(z.boolean(), true),
  skipTentative: z._default(z.boolean(), false),
  skipDeclined: z._default(z.boolean(), true),
  /**
   * Skip events with any of these categories: Outlook category names, or "color:<id>" for Google
   * event colours. Compared without case.
   */
  skipCategories: z._default(
    z.array(z.string().check(z.maxLength(100))).check(z.maxLength(50)),
    [],
  ),
  /**
   * Skip events with any of these categories too, in the form of `skipCategories`. This list
   * belongs to the rule alone: the editor sets it per direction, and a save of the settings for
   * all rules never writes it, while it replaces `skipCategories` in every rule.
   */
  ruleSkipCategories: z._default(
    z.array(z.string().check(z.maxLength(100))).check(z.maxLength(50)),
    [],
  ),
  /**
   * Mirror only events with at least one of these categories, in the form of `skipCategories`. An
   * event in both lists stays out. Empty: no such filter, so an event without a category stays in.
   * The editor sets this list per direction, not for all rules of a user: Outlook events have
   * names and Google events have colours, so one list cannot fit both.
   */
  onlyCategories: z._default(
    z.array(z.string().check(z.maxLength(100))).check(z.maxLength(50)),
    [],
  ),
  /**
   * Working hours: mirror only events that overlap `workStart` to `workEnd` on one of `workDays`
   * (ISO weekdays, Monday 1), read in `workTimeZone`. Blocks keep the event's times. All seven
   * days and no times: no filter. `workEnd` "24:00" is the end of the day. An empty zone means
   * UTC; the editor stores the deployment's.
   */
  workDays: z._default(
    z.array(z.int().check(z.minimum(1), z.maximum(7))).check(
      z.minLength(1),
      z.refine((days) => new Set(days).size === days.length),
    ),
    [...ALL_WEEKDAYS],
  ),
  workStart: z._default(
    z.string().check(z.refine((time) => time === "" || TIME_OF_DAY.test(time))),
    "",
  ),
  workEnd: z._default(
    z.string().check(z.refine((time) => time === "" || END_OF_DAY.test(time))),
    "",
  ),
  /**
   * Any stored text: a zone that a runtime update no longer knows must not break the page or other
   * saves. The filter then reads UTC. The editor accepts only zones that Intl knows.
   */
  workTimeZone: z._default(z.string().check(z.maxLength(64)), ""),
  /** Mark blocks as private so that people with access to the target calendar see no detail. */
  markPrivate: z._default(z.boolean(), true),
  /**
   * Colour of the blocks in the target calendar: a Google event colour ID ("1" to "11"), or an
   * Outlook category name. Empty: no colour, the calendar's default.
   */
  blockColor: z._default(z.string().check(z.maxLength(100)), ""),
  /**
   * Source categories that the blocks carry into the target, in the form of `skipCategories` for
   * `from`. `to` is the target value: an Outlook category name, or a Google colour ID ("1" to
   * "11"). An empty `to` takes `from`, which fits only a direction between two calendars of one
   * provider. `from` is compared without case. Empty list: blocks carry no source category, because
   * a category name can give away what the event is about. A `from` of the form
   * `calendar:<calendar ID>` (see `PASS_CALENDAR_PREFIX`) matches every event of a rule from that
   * source calendar, also events without a category, such as the events that Todoist writes.
   */
  passCategories: z._default(
    z
      .array(
        z.object({
          from: z.string().check(z.maxLength(100)),
          to: z._default(z.string().check(z.maxLength(100)), ""),
          /**
           * True: the block of a busy event that matches `from` shows as tentative. Free and
           * tentative events keep their status. The editor allows it from Google to Outlook only:
           * Google has no tentative status for an event that the user made alone.
           */
          tentative: z._default(z.boolean(), false),
        }),
      )
      .check(z.maxLength(50)),
    [],
  ),
  /**
   * Minutes the block starts before and ends after a timed event, for example for travel time.
   * All-day blocks keep their dates. With 0, a block is exactly as long as its event.
   */
  bufferBefore: bufferMinutes,
  bufferAfter: bufferMinutes,
});

/**
 * The rule options with the checks across fields: a time range has a start and an end, and the
 * end is after the start. A window over midnight is not supported.
 */
export const ruleOptionsSchema = ruleOptionsFields.check(
  z.refine(
    (options) =>
      options.workStart === ""
        ? options.workEnd === ""
        : options.workEnd !== "" && options.workEnd > options.workStart,
    { path: ["workEnd"] },
  ),
);

export type RuleOptions = z.infer<typeof ruleOptionsSchema>;

export function parseRuleOptions(json: string): RuleOptions {
  return ruleOptionsSchema.parse(JSON.parse(json));
}

/** The MCP endpoint and the token page exist only with MCP_ENABLED=1. */
export function mcpEnabled(env: { MCP_ENABLED?: string } | undefined): boolean {
  return env?.MCP_ENABLED === "1";
}

/**
 * The MCP tool `list_events` and the choice to allow it exist only with MCP_EVENTS_ENABLED=1 and
 * MCP_ENABLED=1. Without it, no credential reads calendar events, also one that a user allowed
 * while it was on.
 */
export function mcpEventsEnabled(
  env: { MCP_ENABLED?: string; MCP_EVENTS_ENABLED?: string } | undefined,
): boolean {
  return mcpEnabled(env) && env?.MCP_EVENTS_ENABLED === "1";
}

/**
 * The MCP tools `get_free_busy` and `find_free_time` and the choice to allow them exist only with
 * MCP_FREEBUSY_ENABLED=1 and MCP_ENABLED=1. Without it, no credential reads free/busy times, also
 * one that a user allowed while it was on, or one with event access.
 */
export function mcpFreeBusyEnabled(
  env: { MCP_ENABLED?: string; MCP_FREEBUSY_ENABLED?: string } | undefined,
): boolean {
  return mcpEnabled(env) && env?.MCP_FREEBUSY_ENABLED === "1";
}

/**
 * The writing MCP tools and REST routes (`trigger_sync`, `pause_rule`, `resume_rule`) and the choice
 * to allow them exist only with MCP_SYNC_WRITE_ENABLED=1 and MCP_ENABLED=1. Without it, no credential
 * writes, also one that a user allowed while it was on.
 */
export function mcpSyncWriteEnabled(
  env: { MCP_ENABLED?: string; MCP_SYNC_WRITE_ENABLED?: string } | undefined,
): boolean {
  return mcpEnabled(env) && env?.MCP_SYNC_WRITE_ENABLED === "1";
}

/**
 * The MCP tools `create_event`, `update_event` and `delete_event`, their REST routes and the choice
 * to allow them exist only with MCP_EVENTS_WRITE_ENABLED=1, MCP_EVENTS_ENABLED=1 and MCP_ENABLED=1.
 * Without it, no credential writes events, also one that a user allowed while it was on.
 */
export function mcpEventsWriteEnabled(
  env:
    | { MCP_ENABLED?: string; MCP_EVENTS_ENABLED?: string; MCP_EVENTS_WRITE_ENABLED?: string }
    | undefined,
): boolean {
  return mcpEventsEnabled(env) && env?.MCP_EVENTS_WRITE_ENABLED === "1";
}

/**
 * Event writes that one user may start per day (UTC), through MCP and REST together. A write that
 * failed counts, because the provider may have changed the event. A refusal, a provider throttle, a
 * needed reconnect and a replay of a `requestId` do not: nothing changed at the provider.
 */
export const EVENT_WRITES_PER_DAY = 100;

/**
 * Whether the deployment offers the tools that need `permission`. Event reads, free/busy reads,
 * sync writes and event writes each have their own flag; every other tool exists whenever MCP
 * does.
 */
export function permissionOffered(
  env: {
    MCP_ENABLED?: string;
    MCP_EVENTS_ENABLED?: string;
    MCP_FREEBUSY_ENABLED?: string;
    MCP_SYNC_WRITE_ENABLED?: string;
    MCP_EVENTS_WRITE_ENABLED?: string;
  },
  permission: string,
): boolean {
  if (permission === "events:read") return mcpEventsEnabled(env);
  if (permission === "freebusy:read") return mcpFreeBusyEnabled(env);
  if (permission === "sync:write") return mcpSyncWriteEnabled(env);
  if (permission === "events:write") return mcpEventsWriteEnabled(env);
  return true;
}

export type Provider = "microsoft" | "google";

/** Product names stay untranslated. */
export const PROVIDER_LABEL: Record<Provider, string> = {
  microsoft: "Microsoft 365",
  google: "Google",
};

export interface SetupStatus {
  /** At least one of ALLOWED_EMAILS, ALLOWED_DOMAINS, ADMIN_EMAILS admits someone. */
  accessConfigured: boolean;
  sessionSecret: boolean;
  tokenEncryptionKey: boolean;
  providers: Record<Provider, boolean>;
  /** At least one configured provider is allowed for sign-in. */
  signIn: boolean;
  /** Entries of SIGN_IN_PROVIDERS that name no provider, e.g. "both". Shown on the setup page. */
  unknownSignInEntries: string[];
  /** True if the dashboard can be used: access, both secrets, and a sign-in provider. */
  ready: boolean;
}

/** Report which settings are present. Never returns the values. */
export function setupStatus(env: Env): SetupStatus {
  const accessConfigured = policyAdmitsAnyone(policyFromEnv(env));
  const sessionSecret = (env.SESSION_SECRET ?? "").length >= 32;
  const tokenEncryptionKey = isBase64Key(env.TOKEN_ENCRYPTION_KEY, 32);
  const providers = {
    microsoft: Boolean(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET),
    google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
  };
  const allowed = signInProviders(env);
  const signIn = allowed.microsoft || allowed.google;
  const ready = accessConfigured && sessionSecret && tokenEncryptionKey && signIn;
  const unknownSignInEntries = unknownSignInProviders(env);
  return {
    accessConfigured,
    sessionSecret,
    tokenEncryptionKey,
    providers,
    signIn,
    unknownSignInEntries,
    ready,
  };
}

/**
 * Providers offered for sign-in: the configured ones, limited by SIGN_IN_PROVIDERS if it is set.
 * Connecting accounts is not limited; an org can require sign-in through Entra and still let
 * people connect any Microsoft or Google account.
 */
export function signInProviders(env: Env): Record<Provider, boolean> {
  const configured = {
    microsoft: Boolean(env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET),
    google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
  };
  const listed = signInEntries(env);
  if (listed.length === 0) return configured;
  return {
    microsoft: configured.microsoft && listed.includes("microsoft"),
    google: configured.google && listed.includes("google"),
  };
}

function signInEntries(env: Env): string[] {
  return (env.SIGN_IN_PROVIDERS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);
}

/**
 * Entries of SIGN_IN_PROVIDERS that are neither "microsoft" nor "google". The result is cut to 5
 * entries of 40 characters each: a wrongly pasted value, such as a secret, would show on the
 * public setup page.
 */
export function unknownSignInProviders(env: Env): string[] {
  return signInEntries(env)
    .filter((entry) => entry !== "microsoft" && entry !== "google")
    .map((entry) => entry.slice(0, 40))
    .slice(0, 5);
}

function isBase64Key(value: string | undefined, bytes: number): boolean {
  if (!value) return false;
  try {
    return atob(value.trim()).length === bytes;
  } catch {
    return false;
  }
}
