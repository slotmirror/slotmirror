// Generated from src/api/openapi.json by cli/scripts/api-types.ts. Do not edit: `pnpm cli:types`
// rewrites this file, and cli/test/api-types.node.test.ts fails if it differs.

/** An RFC 9457 problem: the body of every error answer. */
export type Problem = {
  type: "about:blank";
  /** The HTTP reason phrase of `status`. */
  title: string;
  status: number;
  code: "invalid_arguments" | "unauthorized" | "forbidden" | "not_found" | "method_not_allowed" | "limit" | "failed" | "not_ready";
  /** What happened, in English or German after `Accept-Language`. */
  detail: string;
};

/** The codes of the error catalog. Codes are added, never renamed. */
export const ERROR_CODES: readonly Problem["code"][] = ["invalid_arguments","unauthorized","forbidden","not_found","method_not_allowed","limit","failed","not_ready"];

/** The query parameters of `GET /accounts` (`list_accounts`). */
export type ListAccountsParameters = Record<string, never>;

/** The answer of `GET /accounts` (`list_accounts`). */
export type ListAccountsAnswer = {
  accounts: Array<{
    id: string;
    provider: string;
    email: string;
    name: string;
    needsReconnect: boolean;
    calendars: number;
  }>;
  truncated: boolean;
};

/** The query parameters of `GET /calendars` (`list_calendars`). */
export type ListCalendarsParameters = Record<string, never>;

/** The answer of `GET /calendars` (`list_calendars`). */
export type ListCalendarsAnswer = {
  calendars: Array<{
    id: string;
    accountId: string;
    name: string;
    default: boolean;
    source: boolean;
    writable: boolean;
  }>;
  truncated: boolean;
};

/** The query parameters of `GET /rules` (`list_rules`). */
export type ListRulesParameters = Record<string, never>;

/** The answer of `GET /rules` (`list_rules`). */
export type ListRulesAnswer = {
  rules: Array<{
    id: string;
    source: {
      accountId: string;
      calendar: string;
    };
    target: {
      accountId: string;
      calendar: string;
    };
    enabled: boolean;
    detailLevel: string | null;
    daysAhead: number | null;
    bufferBefore: number | null;
    bufferAfter: number | null;
    filters: {
      categories: boolean;
      workingHours: boolean;
    } | null;
  }>;
  truncated: boolean;
};

/** The query parameters of `GET /status` (`get_sync_status`). */
export type GetSyncStatusParameters = Record<string, never>;

/** The answer of `GET /status` (`get_sync_status`). */
export type GetSyncStatusAnswer = {
  rules: Array<{
    ruleId: string;
    enabled: boolean;
    state: "ok" | "partial" | "error" | "paused" | "reconnect" | "stale" | "unknown";
    at: string | null;
    code?: string;
    failed?: number;
    remaining?: number;
    changes?: {
      create: number;
      update: number;
      delete: number;
      unchanged: number;
    };
    blocks: number | null;
    blocksExact: boolean;
    blocksAt: string | null;
  }>;
  truncated: boolean;
};

/** The query parameters of `GET /events` (`list_events`). */
export type ListEventsParameters = {
  /** Start of the window: a date (YYYY-MM-DD, midnight in timeZone) or a date and time with an offset. Default: today 00:00 in timeZone. */
  start?: string;
  /** End of the window, exclusive, in the same forms. Default: one day after start. At most 31 days after start. */
  end?: string;
  /** IANA time zone for dates and for the times in the answer, for example Europe/Vienna. Default: the zone of the user's working hours, else UTC. */
  timeZone?: string;
  /** Only these accounts, by ID or email address, as list_accounts names them. */
  accounts?: Array<string>;
  /** Only these calendars, by name or ID. */
  calendars?: Array<string>;
  /** Only events whose shown title or location contains this text, ignoring case. */
  query?: string;
  /** Also list the blocks that slotmirror wrote. Default: false. */
  includeMirrors?: boolean;
};

/** The answer of `GET /events` (`list_events`). */
export type ListEventsAnswer = {
  start: string;
  end: string;
  timeZone: string;
  events: Array<{
    accountId: string;
    account: string;
    calendar: string;
    title: string | null;
    location: string | null;
    start: string;
    end: string;
    allDay: boolean;
    showAs: "free" | "tentative" | "busy" | "oof" | "workingElsewhere" | "unknown";
    private: boolean;
    declined: boolean;
    recurring: boolean;
    mirror: boolean;
  }>;
  errors: Array<{
    accountId: string;
    calendar: string;
    code: "reconnect" | "throttled" | "gone" | "failed";
    retryAfterSeconds?: number;
  }>;
  truncated: boolean;
  calendarsTruncated: boolean;
};

/** The query parameters of `GET /freebusy` (`get_free_busy`). */
export type GetFreeBusyParameters = {
  /** Start of the window: a date (YYYY-MM-DD, midnight in timeZone) or a date and time with an offset. Default: today 00:00 in timeZone. */
  start?: string;
  /** End of the window, exclusive, in the same forms. Default: one day after start. At most 31 days after start. */
  end?: string;
  /** IANA time zone for dates, working hours and the times in the answer, for example Europe/Vienna. Default: the zone of the user's working hours, else UTC. */
  timeZone?: string;
  /** Only these accounts, by ID or email address, as list_accounts names them. */
  accounts?: Array<string>;
  /** Only these calendars, by name or ID. */
  calendars?: Array<string>;
};

/** The answer of `GET /freebusy` (`get_free_busy`). */
export type GetFreeBusyAnswer = {
  start: string;
  end: string;
  timeZone: string;
  busy: Array<{
    start: string;
    end: string;
  }>;
  errors: Array<{
    accountId: string;
    calendar: string;
    code: "reconnect" | "throttled" | "gone" | "failed";
    retryAfterSeconds?: number;
  }>;
  truncated: boolean;
  calendarsTruncated: boolean;
};

/** The query parameters of `GET /free-time` (`find_free_time`). */
export type FindFreeTimeParameters = {
  /** Start of the window: a date (YYYY-MM-DD, midnight in timeZone) or a date and time with an offset. Default: today 00:00 in timeZone. */
  start?: string;
  /** End of the window, exclusive, in the same forms. Default: one day after start. At most 31 days after start. */
  end?: string;
  /** IANA time zone for dates, working hours and the times in the answer, for example Europe/Vienna. Default: the zone of the user's working hours, else UTC. */
  timeZone?: string;
  /** Only these accounts, by ID or email address, as list_accounts names them. */
  accounts?: Array<string>;
  /** Only these calendars, by name or ID. */
  calendars?: Array<string>;
  /** The length of the meeting in minutes. Each free stretch is at least this long. */
  durationMinutes: number;
  /** Start of the working hours in timeZone, HH:MM. Together with workEnd. Without both, free time can lie at any hour. */
  workStart?: string;
  /** End of the working hours in timeZone, HH:MM, or 24:00. After workStart. */
  workEnd?: string;
  /** Only these weekdays, for example mon to fri. Default: every day. */
  workDays?: Array<"mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun">;
};

/** The answer of `GET /free-time` (`find_free_time`). */
export type FindFreeTimeAnswer = {
  start: string;
  end: string;
  timeZone: string;
  durationMinutes: number;
  free: Array<{
    start: string;
    end: string;
  }>;
  errors: Array<{
    accountId: string;
    calendar: string;
    code: "reconnect" | "throttled" | "gone" | "failed";
    retryAfterSeconds?: number;
  }>;
  truncated: boolean;
  calendarsTruncated: boolean;
};

/** Each operation of the REST API: its path below `/api/v1`, its parameters and its answer. */
export interface Operations {
  list_accounts: {
    path: "/accounts";
    parameters: ListAccountsParameters;
    answer: ListAccountsAnswer;
  };
  list_calendars: {
    path: "/calendars";
    parameters: ListCalendarsParameters;
    answer: ListCalendarsAnswer;
  };
  list_rules: {
    path: "/rules";
    parameters: ListRulesParameters;
    answer: ListRulesAnswer;
  };
  get_sync_status: {
    path: "/status";
    parameters: GetSyncStatusParameters;
    answer: GetSyncStatusAnswer;
  };
  list_events: {
    path: "/events";
    parameters: ListEventsParameters;
    answer: ListEventsAnswer;
  };
  get_free_busy: {
    path: "/freebusy";
    parameters: GetFreeBusyParameters;
    answer: GetFreeBusyAnswer;
  };
  find_free_time: {
    path: "/free-time";
    parameters: FindFreeTimeParameters;
    answer: FindFreeTimeAnswer;
  };
}

export type OperationName = keyof Operations;

/** The path of each operation below `/api/v1`. */
export const OPERATION_PATHS: { readonly [N in OperationName]: Operations[N]["path"] } = {
  list_accounts: "/accounts",
  list_calendars: "/calendars",
  list_rules: "/rules",
  get_sync_status: "/status",
  list_events: "/events",
  get_free_busy: "/freebusy",
  find_free_time: "/free-time",
};
