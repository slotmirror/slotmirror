// Generated from src/api/openapi-all-writes.json and src/api/openapi.json by
// cli/scripts/api-types.ts. Do not edit: `pnpm cli:types`
// rewrites this file, and cli/test/api-types.node.test.ts fails if it differs.

/** An RFC 9457 problem: the body of every error answer. */
export type Problem = {
  type: "about:blank";
  /** The HTTP reason phrase of `status`. */
  title: string;
  status: number;
  code: "invalid_arguments" | "unauthorized" | "forbidden" | "not_found" | "method_not_allowed" | "conflict" | "limit" | "failed" | "not_ready";
  /** What happened, in English or German after `Accept-Language`. */
  detail: string;
  /** Only with `code` conflict: why the event write may not run. */
  reason?: "request_reused" | "request_running" | "reconnect" | "not_found" | "cancelled" | "slotmirror_block" | "series_master" | "has_attendees";
};

/** The codes of the error catalog. Codes are added, never renamed. */
export const ERROR_CODES: readonly Problem["code"][] = ["invalid_arguments","unauthorized","forbidden","not_found","method_not_allowed","conflict","limit","failed","not_ready"];

/** The query parameters of `GET /accounts` (`list_accounts`). */
export type ListAccountsParameters = Record<string, never>;

/** The path parameters of `GET /accounts` (`list_accounts`). */
export type ListAccountsPathParameters = Record<string, never>;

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

/** The path parameters of `GET /calendars` (`list_calendars`). */
export type ListCalendarsPathParameters = Record<string, never>;

/** The answer of `GET /calendars` (`list_calendars`). */
export type ListCalendarsAnswer = {
  calendars: Array<{
    id: string;
    accountId: string;
    name: string;
    default: boolean;
    source: boolean;
    writable: boolean;
    eventsWrite?: boolean;
  }>;
  truncated: boolean;
};

/** The query parameters of `GET /rules` (`list_rules`). */
export type ListRulesParameters = Record<string, never>;

/** The path parameters of `GET /rules` (`list_rules`). */
export type ListRulesPathParameters = Record<string, never>;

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

/** The path parameters of `GET /status` (`get_sync_status`). */
export type GetSyncStatusPathParameters = Record<string, never>;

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

/** The path parameters of `GET /events` (`list_events`). */
export type ListEventsPathParameters = Record<string, never>;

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
    eventId?: string;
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

/** The query parameters of `POST /events` (`create_event`). */
export type CreateEventParameters = Record<string, never>;

/** The path parameters of `POST /events` (`create_event`). */
export type CreateEventPathParameters = Record<string, never>;

/** The JSON body of `POST /events` (`create_event`). */
export type CreateEventBody = {
  /** The ID of a calendar, as list_calendars names it. Its owner must have opened it for event writes on the Calendars page. */
  calendarId: string;
  /** The title. */
  title: string;
  /** A date and time with its offset, such as 2026-12-15T09:00:00+01:00, or a date (YYYY-MM-DD) for an all-day event. Start and end take the same form; the end is exclusive. */
  start: string;
  /** A date and time with its offset, such as 2026-12-15T09:00:00+01:00, or a date (YYYY-MM-DD) for an all-day event. Start and end take the same form; the end is exclusive. */
  end: string;
  /** IANA time zone that the calendar shows a timed event in, such as Europe/Vienna. Google keeps it; Outlook stores the time in UTC. Not for all-day events. */
  timeZone?: string;
  /** The location. */
  location?: string;
  /** The description, plain text. */
  body?: string;
  /** How the event shows in free/busy. Google knows only busy and free. Default: busy. */
  showAs?: "free" | "tentative" | "busy" | "oof" | "workingElsewhere";
  /** Mark the event private. Default: false. */
  private?: boolean;
  /** A new random value per event, such as a UUID. A retry with the same value and the same arguments within 24 hours returns the first answer and writes nothing. */
  requestId: string;
};

/** The answer of `POST /events` (`create_event`). */
export type CreateEventAnswer = {
  eventId: string;
  calendarId: string;
  replayed: boolean;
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

/** The path parameters of `GET /freebusy` (`get_free_busy`). */
export type GetFreeBusyPathParameters = Record<string, never>;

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

/** The path parameters of `GET /free-time` (`find_free_time`). */
export type FindFreeTimePathParameters = Record<string, never>;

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

/** The query parameters of `POST /sync` (`trigger_sync`). */
export type TriggerSyncParameters = Record<string, never>;

/** The path parameters of `POST /sync` (`trigger_sync`). */
export type TriggerSyncPathParameters = Record<string, never>;

/** The JSON body of `POST /sync` (`trigger_sync`). */
export type TriggerSyncBody = {
  /** Sync only the target account of this rule. Default: the target accounts of all enabled rules. */
  ruleId?: string;
};

/** The answer of `POST /sync` (`trigger_sync`). */
export type TriggerSyncAnswer = {
  requested: Array<string>;
  failed: Array<string>;
  truncated: boolean;
};

/** The query parameters of `POST /rules/{ruleId}/pause` (`pause_rule`). */
export type PauseRuleParameters = Record<string, never>;

/** The path parameters of `POST /rules/{ruleId}/pause` (`pause_rule`). */
export type PauseRulePathParameters = {
  /** The ID of one of the user's rules, as list_rules names it. */
  ruleId: string;
};

/** The JSON body of `POST /rules/{ruleId}/pause` (`pause_rule`). */
export type PauseRuleBody = {
  /** false (default): remove the blocks that this rule wrote into its target calendar. true: leave them there; they keep showing as busy, but no longer follow changes in the source. */
  keepCopies?: boolean;
};

/** The answer of `POST /rules/{ruleId}/pause` (`pause_rule`). */
export type PauseRuleAnswer = {
  ruleId: string;
  enabled: false;
  changed: boolean;
  copies: "kept" | "removal_queued" | "removal_failed";
};

/** The query parameters of `POST /rules/{ruleId}/resume` (`resume_rule`). */
export type ResumeRuleParameters = Record<string, never>;

/** The path parameters of `POST /rules/{ruleId}/resume` (`resume_rule`). */
export type ResumeRulePathParameters = {
  /** The ID of one of the user's rules, as list_rules names it. */
  ruleId: string;
};

/** The answer of `POST /rules/{ruleId}/resume` (`resume_rule`). */
export type ResumeRuleAnswer = {
  ruleId: string;
  enabled: true;
  changed: boolean;
  syncRequested: boolean;
};

/** The query parameters of `PATCH /events/{eventId}` (`update_event`). */
export type UpdateEventParameters = Record<string, never>;

/** The path parameters of `PATCH /events/{eventId}` (`update_event`). */
export type UpdateEventPathParameters = {
  /** The eventId of an event, as list_events or create_event returned it. */
  eventId: string;
};

/** The JSON body of `PATCH /events/{eventId}` (`update_event`). */
export type UpdateEventBody = {
  /** The title. */
  title?: string;
  /** A date and time with its offset, such as 2026-12-15T09:00:00+01:00, or a date (YYYY-MM-DD) for an all-day event. Start and end take the same form; the end is exclusive. Start and end change together. */
  start?: string;
  /** A date and time with its offset, such as 2026-12-15T09:00:00+01:00, or a date (YYYY-MM-DD) for an all-day event. Start and end take the same form; the end is exclusive. Start and end change together. */
  end?: string;
  /** IANA time zone that the calendar shows a timed event in, such as Europe/Vienna. Google keeps it; Outlook stores the time in UTC. Not for all-day events. */
  timeZone?: string;
  /** The location. */
  location?: string;
  /** The description, plain text. */
  body?: string;
  /** How the event shows in free/busy. Google knows only busy and free. */
  showAs?: "free" | "tentative" | "busy" | "oof" | "workingElsewhere";
  /** Mark the event private. */
  private?: boolean;
  /** Optional. A retry with the same value and the same arguments within 24 hours returns the first answer and writes nothing. */
  requestId?: string;
};

/** The answer of `PATCH /events/{eventId}` (`update_event`). */
export type UpdateEventAnswer = {
  eventId: string;
  replayed: boolean;
};

/** The query parameters of `DELETE /events/{eventId}` (`delete_event`). */
export type DeleteEventParameters = Record<string, never>;

/** The path parameters of `DELETE /events/{eventId}` (`delete_event`). */
export type DeleteEventPathParameters = {
  /** The eventId of an event, as list_events or create_event returned it. */
  eventId: string;
};

/** The JSON body of `DELETE /events/{eventId}` (`delete_event`). */
export type DeleteEventBody = {
  /** Optional. A retry with the same value and the same arguments within 24 hours returns the first answer and writes nothing. */
  requestId?: string;
};

/** The answer of `DELETE /events/{eventId}` (`delete_event`). */
export type DeleteEventAnswer = {
  eventId: string;
  deleted: true;
  replayed: boolean;
};

/** Each operation of the REST API: its method and path, its parameters, body and answer. */
export interface Operations {
  list_accounts: {
    method: "GET";
    path: "/accounts";
    parameters: ListAccountsParameters;
    pathParameters: ListAccountsPathParameters;
    body: undefined;
    answer: ListAccountsAnswer;
  };
  list_calendars: {
    method: "GET";
    path: "/calendars";
    parameters: ListCalendarsParameters;
    pathParameters: ListCalendarsPathParameters;
    body: undefined;
    answer: ListCalendarsAnswer;
  };
  list_rules: {
    method: "GET";
    path: "/rules";
    parameters: ListRulesParameters;
    pathParameters: ListRulesPathParameters;
    body: undefined;
    answer: ListRulesAnswer;
  };
  get_sync_status: {
    method: "GET";
    path: "/status";
    parameters: GetSyncStatusParameters;
    pathParameters: GetSyncStatusPathParameters;
    body: undefined;
    answer: GetSyncStatusAnswer;
  };
  list_events: {
    method: "GET";
    path: "/events";
    parameters: ListEventsParameters;
    pathParameters: ListEventsPathParameters;
    body: undefined;
    answer: ListEventsAnswer;
  };
  create_event: {
    method: "POST";
    path: "/events";
    parameters: CreateEventParameters;
    pathParameters: CreateEventPathParameters;
    body: CreateEventBody;
    answer: CreateEventAnswer;
  };
  get_free_busy: {
    method: "GET";
    path: "/freebusy";
    parameters: GetFreeBusyParameters;
    pathParameters: GetFreeBusyPathParameters;
    body: undefined;
    answer: GetFreeBusyAnswer;
  };
  find_free_time: {
    method: "GET";
    path: "/free-time";
    parameters: FindFreeTimeParameters;
    pathParameters: FindFreeTimePathParameters;
    body: undefined;
    answer: FindFreeTimeAnswer;
  };
  trigger_sync: {
    method: "POST";
    path: "/sync";
    parameters: TriggerSyncParameters;
    pathParameters: TriggerSyncPathParameters;
    body: TriggerSyncBody;
    answer: TriggerSyncAnswer;
  };
  pause_rule: {
    method: "POST";
    path: "/rules/{ruleId}/pause";
    parameters: PauseRuleParameters;
    pathParameters: PauseRulePathParameters;
    body: PauseRuleBody;
    answer: PauseRuleAnswer;
  };
  resume_rule: {
    method: "POST";
    path: "/rules/{ruleId}/resume";
    parameters: ResumeRuleParameters;
    pathParameters: ResumeRulePathParameters;
    body: undefined;
    answer: ResumeRuleAnswer;
  };
  update_event: {
    method: "PATCH";
    path: "/events/{eventId}";
    parameters: UpdateEventParameters;
    pathParameters: UpdateEventPathParameters;
    body: UpdateEventBody;
    answer: UpdateEventAnswer;
  };
  delete_event: {
    method: "DELETE";
    path: "/events/{eventId}";
    parameters: DeleteEventParameters;
    pathParameters: DeleteEventPathParameters;
    body: DeleteEventBody;
    answer: DeleteEventAnswer;
  };
}

export type OperationName = keyof Operations;

/** The path of each operation below `/api/v1`. `{name}` marks a path parameter. */
export const OPERATION_PATHS: { readonly [N in OperationName]: Operations[N]["path"] } = {
  list_accounts: "/accounts",
  list_calendars: "/calendars",
  list_rules: "/rules",
  get_sync_status: "/status",
  list_events: "/events",
  create_event: "/events",
  get_free_busy: "/freebusy",
  find_free_time: "/free-time",
  trigger_sync: "/sync",
  pause_rule: "/rules/{ruleId}/pause",
  resume_rule: "/rules/{ruleId}/resume",
  update_event: "/events/{eventId}",
  delete_event: "/events/{eventId}",
};

/** The HTTP method of each operation. */
export const OPERATION_METHODS: { readonly [N in OperationName]: Operations[N]["method"] } = {
  list_accounts: "GET",
  list_calendars: "GET",
  list_rules: "GET",
  get_sync_status: "GET",
  list_events: "GET",
  create_event: "POST",
  get_free_busy: "GET",
  find_free_time: "GET",
  trigger_sync: "POST",
  pause_rule: "POST",
  resume_rule: "POST",
  update_event: "PATCH",
  delete_event: "DELETE",
};
