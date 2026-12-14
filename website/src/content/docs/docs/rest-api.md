---
title: REST API
description: Read your accounts, calendars, rules, sync status and, if you allow it, your free and busy times and your events over HTTP, or control the sync, with an OpenAPI document.
---

slotmirror has an optional REST API below `/api/v1`. It answers the same questions as the
[MCP server](/docs/mcp/), for scripts, dashboards and the [command line](/docs/cli/). By default it
reads and cannot change anything; [sync control](#sync-control) and
[event writes](#event-writes) are off by default. Each resource is
the MCP tool of the same name: the same fields, the same permissions and the same limits.

The API is on when the MCP server is on (`MCP_ENABLED=1`). While it is off, every path below
`/api/v1` answers 404. `/api/v1/events` exists only with `MCP_EVENTS_ENABLED=1`, as `list_events` does.
`/api/v1/freebusy` and `/api/v1/free-time` exist only with `MCP_FREEBUSY_ENABLED=1`, as their tools do.
The sync control routes exist only with `MCP_SYNC_WRITE_ENABLED=1`, the event write routes only with
`MCP_EVENTS_WRITE_ENABLED=1` and `MCP_EVENTS_ENABLED=1`.

## Authenticate

Send a personal token from **API tokens** in the `Authorization` header, never in the URL:

```sh
curl -H "Authorization: Bearer sm_pat_..." https://sync.example.com/api/v1/status
```

An OAuth access token of a [connected app](/docs/mcp/#connected-apps) works too. The API reads no
cookie: a signed-in browser session gets no answer without a token. A token shows only the data of
the user who created it, also for an admin.

## Resources

| Resource                | Tool              | Answer                                                            |
| ----------------------- | ----------------- | ----------------------------------------------------------------- |
| `GET /api/v1/accounts`  | `list_accounts`   | Connected accounts, and whether one needs reconnecting            |
| `GET /api/v1/calendars` | `list_calendars`  | Calendars of the accounts: default, source, writable              |
| `GET /api/v1/rules`     | `list_rules`      | Rules: source, target, detail level, buffers, filters that are on |
| `GET /api/v1/status`    | `get_sync_status` | For each rule: state of the last run, its changes, its blocks     |
| `GET /api/v1/events`    | `list_events`     | Events of all source calendars in a window. Only if allowed       |
| `GET /api/v1/freebusy`  | `get_free_busy`   | Busy times of all source calendars in a window. Only if allowed   |
| `GET /api/v1/free-time` | `find_free_time`  | Free stretches of a given length in a window. Only if allowed     |

The [MCP page](/docs/mcp/#tools) explains the fields, the states of a rule and what an event answer
leaves out. A calendar's `source` is true if `/events` reads it; its `id` works in the `calendars`
parameter of `/events`. An answer lists at most 500 calendars, 200 rules or 100 accounts, and sets
`truncated` if more exist.

### Events

The query parameters of `/events` have the names of the arguments of `list_events`. All are optional.
Repeat a parameter for a list:

```sh
curl -H "Authorization: Bearer sm_pat_..." \
  "https://sync.example.com/api/v1/events?start=2026-05-04&end=2026-05-09&timeZone=Europe/Vienna&accounts=me@example.com&accounts=me@work.example"
```

| Parameter        | Meaning                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------ |
| `start`, `end`   | A date (`2026-05-04`, midnight in `timeZone`) or a date and time with an offset            |
| `timeZone`       | IANA zone for dates and for the times in the answer. Default: your working hours, else UTC |
| `accounts`       | Only these accounts, by ID or address. Repeat for more                                     |
| `calendars`      | Only calendars with these names or IDs. Repeat for more                                    |
| `query`          | Only events whose shown title or location contains this text                               |
| `includeMirrors` | `true` to also list the blocks that slotmirror wrote                                       |

Only a token or app that you allowed to read events gets an answer; others get 403. A calendar that
cannot be read stands in `errors` of the answer with `reconnect`, `throttled`, `gone` or `failed`. The
answer is still a success: the events of the other calendars are complete.

### Free and busy times

`/freebusy` and `/free-time` take the parameters `start`, `end`, `timeZone`, `accounts` and
`calendars` as `/events` does. `/free-time` also needs `durationMinutes`, a whole number from 5 to
480, and takes `workStart`, `workEnd` and `workDays` (repeat it for more days):

```sh
curl -H "Authorization: Bearer sm_pat_..." \
  "https://sync.example.com/api/v1/free-time?start=2026-05-04&end=2026-05-09&timeZone=Europe/Vienna&durationMinutes=60&workStart=09:00&workEnd=17:00&workDays=mon&workDays=tue&workDays=wed&workDays=thu&workDays=fri"
```

Only a token or app that you allowed to read free and busy times, or events, gets an answer; others
get 403. These resources need `MCP_FREEBUSY_ENABLED=1`, not `MCP_EVENTS_ENABLED`. The
[MCP page](/docs/mcp/#free-and-busy-times) explains what counts as busy.

The other resources take no parameters. A parameter that a resource does not know is refused with 400,
so that a typo does not go unnoticed.

## Sync control

Off by default. With `MCP_SYNC_WRITE_ENABLED=1`, three routes change the sync. They are the MCP
tools [`trigger_sync`, `pause_rule` and `resume_rule`](/docs/mcp/#sync-control):

| Route                                | Tool           | What it does                                                   |
| ------------------------------------ | -------------- | -------------------------------------------------------------- |
| `POST /api/v1/sync`                  | `trigger_sync` | Asks for a sync soon, of one rule or of all rules that are on  |
| `POST /api/v1/rules/{ruleId}/pause`  | `pause_rule`   | Turns the rule off, and removes its blocks unless `keepCopies` |
| `POST /api/v1/rules/{ruleId}/resume` | `resume_rule`  | Turns the rule on again and asks for a sync                    |

Only a token or app that you allowed to control the sync gets an answer; others get 403. The body is
empty or a JSON object with the other arguments, at most 32 KB. The path names the rule; the body must
not name it again:

```sh
curl -X POST -H "Authorization: Bearer sm_pat_..." -H "Content-Type: application/json" \
  -d '{"keepCopies":true}' https://sync.example.com/api/v1/rules/<rule id>/pause
```

A user can request a sync once a minute. An earlier `POST /api/v1/sync` gets 429 with `Retry-After`.
A resume within that minute turns the rule on with `syncRequested` false.
The [MCP page](/docs/mcp/#sync-control) says what each choice does with the blocks.

## Event writes

Off by default. With `MCP_EVENTS_WRITE_ENABLED=1` and `MCP_EVENTS_ENABLED=1`, three routes write
events. They are the MCP tools
[`create_event`, `update_event` and `delete_event`](/docs/mcp/#event-writes):

| Route                             | Tool           | What it does                                               |
| --------------------------------- | -------------- | ---------------------------------------------------------- |
| `POST /api/v1/events`             | `create_event` | Creates one event without attendees in an open calendar    |
| `PATCH /api/v1/events/{eventId}`  | `update_event` | Changes the fields in the body; `start` and `end` together |
| `DELETE /api/v1/events/{eventId}` | `delete_event` | Deletes the event or the occurrence                        |

Only a token or app that you allowed to write events gets an answer; others get 403. A calendar
that you did not open for writes on **Calendars** gets 403 too. `GET /api/v1/calendars` names
`eventsWrite` for each calendar while event writes are on: `true` if the calendar accepts event
writes, because its owner opened it and slotmirror may edit it. A client can pick one first.
The body is a JSON object of at most 32 KB; the path names the event, and the body must not name it
again. `GET /api/v1/events` names the `eventId` of each event while event writes are on:

```sh
curl -X POST -H "Authorization: Bearer sm_pat_..." -H "Content-Type: application/json" \
  -d '{"calendarId":"<calendar id>","title":"Focus","start":"2026-12-15T09:00:00+01:00","end":"2026-12-15T11:00:00+01:00","requestId":"<random value>"}' \
  https://sync.example.com/api/v1/events
```

An event with other attendees, a whole series, a cancelled event, a block that slotmirror wrote, an
account that needs a new connection and a `requestId` that belongs to other arguments or still runs
in the same connected account get 409 with `code` `conflict`, and the member `reason` names which. A user can write 100 events a
day; the next write gets 429 with `Retry-After` until 00:00 UTC. A provider that asks to wait gives
429 with its seconds.

## Errors

An error answer has the type `application/problem+json` ([RFC 9457](https://www.rfc-editor.org/rfc/rfc9457)).
Act on `code`; `detail` is text for people, in English or, with `Accept-Language: de`, in German.

```json
{
  "type": "about:blank",
  "title": "Too Many Requests",
  "status": 429,
  "code": "limit",
  "detail": "Your daily limit for tool calls is reached. It resets at 00:00 UTC."
}
```

| Status | `code`               | Meaning                                                                          |
| ------ | -------------------- | -------------------------------------------------------------------------------- |
| 400    | `invalid_arguments`  | A query parameter is unknown or invalid. `detail` says what is allowed           |
| 401    | `unauthorized`       | No valid token                                                                   |
| 403    | `forbidden`          | The API is off for members, the token may not do this, or the calendar is closed |
| 404    | `not_found`          | No such resource, rule, calendar or event, or the API or this resource is off    |
| 405    | `method_not_allowed` | The path does not take this method. `Allow` names the ones it takes              |
| 409    | `conflict`           | The event may not change, or the `requestId` is in use. `reason` says why        |
| 429    | `limit`              | A limit is reached. `Retry-After` gives the seconds to wait                      |
| 500    | `failed`             | The server failed. Try again later                                               |
| 503    | `not_ready`          | The deployment has not finished its setup                                        |

MCP uses the same codes and texts: a tool error there carries the `detail` text.

## Limits

A REST call counts as one tool call. REST and MCP share the daily limits of a user and of the
deployment, and the budget of database rows, as the [MCP page](/docs/mcp/#limits) describes. A
refused call does not count, with one exception: `/events`, `/freebusy` and `/free-time` check the
length of their window after the call started, so a window longer than 31 days counts.

## OpenAPI

`GET /api/v1/openapi.json` returns an OpenAPI 3.1 document of the API, without a token. It is built
from the same catalog as the MCP tools when slotmirror is built, so it matches the deployment's
version. With `MCP_SYNC_WRITE_ENABLED=1` it also lists the sync control routes, and with event
writes on the event write routes. Point a client generator or an API tool at it.

## Versions

The version is part of the path. Changes within `v1` only add: new resources, new parameters, new
fields in an answer, new error codes. A client must ignore fields that it does not know. A change that
removes or renames something gets a new version.
