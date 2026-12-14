---
title: Command line
description: Read your accounts, calendars, rules, sync status, free and busy times and events from a terminal or a script with the slotmirror command.
---

The `slotmirror` command reads a deployment through its [REST API](/docs/rest-api/). It shows your
accounts, calendars, rules, the sync status and, if you allow it, your free and busy times and your events. It cannot change
anything. Tables are for people; `--json` prints the answer of the API unchanged, for scripts and
agents.

## Install

The command needs Node.js 24.21 or later. It is not on npm yet. Build it from a clone of the
repository:

```sh
pnpm install
pnpm --filter slotmirror-cli build
node cli/dist/bin.js --help
```

## Sign in

The command needs the address of your deployment and a personal token from **API tokens**:

```sh
export SLOTMIRROR_URL=https://sync.example.com
export SLOTMIRROR_TOKEN=sm_pat_...
```

The API must be on for the deployment (`MCP_ENABLED=1`). The token goes over HTTPS only; plain HTTP
works only for a deployment on your own machine, such as `http://localhost:8787`. The command never
prints the token and follows no redirect, so that the token goes only to the address you set.

## Commands

| Command     | Shows                                                                  | Resource                |
| ----------- | ---------------------------------------------------------------------- | ----------------------- |
| `accounts`  | Connected accounts, and whether one needs reconnecting                 | `GET /api/v1/accounts`  |
| `calendars` | Calendars of the accounts: default, source, writable                   | `GET /api/v1/calendars` |
| `rules`     | Rules: source, target, enabled, detail level, days ahead               | `GET /api/v1/rules`     |
| `status`    | For each rule: state of the last run, its changes, its blocks          | `GET /api/v1/status`    |
| `events`    | Events of the source calendars in a window, if the token may read them | `GET /api/v1/events`    |
| `freebusy`  | Busy times of all source calendars in a window, without titles         | `GET /api/v1/freebusy`  |
| `free-time` | Free stretches of at least a given length in a window                  | `GET /api/v1/free-time` |

```sh
$ slotmirror accounts
ID     PROVIDER   EMAIL            NAME     CALENDARS  STATE
acc-1  microsoft  me@work.example  Work     3          ok
acc-2  google     me@example.com   Private  1          reconnect
```

A note about the answer, such as a list that holds only the first items or a calendar that could not
be read, goes to stderr. stdout holds only the table.

### Events

```sh
slotmirror events --from 2026-05-04 --to 2026-05-09 --time-zone Europe/Vienna --calendar Work
```

| Option              | Query parameter  | Meaning                                                                 |
| ------------------- | ---------------- | ----------------------------------------------------------------------- |
| `--from`            | `start`          | A date (`2026-05-04`) or a date and time with an offset. Default: today |
| `--to`              | `end`            | End, exclusive, in the same forms. Default: one day after `--from`      |
| `--time-zone`       | `timeZone`       | IANA zone for dates and for the times in the answer                     |
| `--calendar`        | `calendars`      | Only calendars with this name or ID. Repeat for more                    |
| `--account`         | `accounts`       | Only this account, by ID or address. Repeat for more                    |
| `--query`           | `query`          | Only events whose shown title or location contains this text            |
| `--include-mirrors` | `includeMirrors` | Also list the blocks that slotmirror wrote                              |

A window can be at most 31 days long. Only a token that you allowed to read events gets an answer.

### Free and busy times

`freebusy` lists the times when you are busy, joined across all source calendars. It shows no
titles. `free-time` lists the free stretches that are at least as long as a meeting. A meeting fits
anywhere inside a stretch.

```sh
slotmirror freebusy --from 2026-05-04 --to 2026-05-09 --time-zone Europe/Vienna
slotmirror free-time --duration 60 --from 2026-05-04 --to 2026-05-09 \
  --work-start 09:00 --work-end 17:00 --work-day mon --work-day tue --work-day wed
```

Both commands take `--from`, `--to`, `--time-zone`, `--calendar` and `--account` as `events` does.
`free-time` also takes these options:

| Option         | Query parameter   | Meaning                                                                  |
| -------------- | ----------------- | ------------------------------------------------------------------------ |
| `--duration`   | `durationMinutes` | Length of the meeting in minutes, 5 to 480. Required                     |
| `--work-start` | `workStart`       | Start of the working hours in `--time-zone`, `HH:MM`. Needs `--work-end` |
| `--work-end`   | `workEnd`         | End of the working hours, `HH:MM` or `24:00`, after `--work-start`       |
| `--work-day`   | `workDays`        | Only this weekday, `mon` to `sun`. Repeat for more. Default: every day   |

A window can be at most 31 days long. Only a token that you allowed to read free and busy times, or
events, gets an answer, and the deployment must set `MCP_FREEBUSY_ENABLED=1`. A refusal exits with 5 or 6,
and the message lists the possible causes: the token lacks the free/busy grant, an admin turned the
API off for members, or free and busy times or the whole API are off on the deployment. A calendar that
could not be read is named on stderr, and its busy time is missing from the answer.

## JSON

With `--json`, the command prints the body of the API's answer as the server sent it, followed by a
newline. The fields are the ones of the [REST API](/docs/rest-api/) and its OpenAPI document. An error
of the API is printed the same way, as its `application/problem+json` body, and the exit code names it.

```sh
slotmirror status --json | jq '.rules[] | select(.state != "ok")'
```

## Exit codes

| Code | Meaning                                                                                                    |
| ---- | ---------------------------------------------------------------------------------------------------------- |
| 0    | The answer was printed                                                                                     |
| 1    | The address answered, but not as the slotmirror REST API, or redirected                                    |
| 2    | A wrong command, option or address, or `SLOTMIRROR_URL` is not set                                         |
| 3    | `invalid_arguments`: the API refused an option value, for example a wrong date                             |
| 4    | `unauthorized`: no token, a token with a space or line break, or an unknown token                          |
| 5    | `forbidden`: an admin turned the API off for members, or the token may not read events, free or busy times |
| 6    | `not_found`: the API, `/events`, `/freebusy` or `/free-time` is off on this deployment                     |
| 7    | `method_not_allowed`                                                                                       |
| 8    | `limit`: a daily limit is reached. The message names the seconds to wait                                   |
| 9    | `failed`: the server failed. Try again later                                                               |
| 10   | `not_ready`: the deployment has not finished its setup                                                     |
| 11   | No answer: the address did not resolve, refused the connection or timed out                                |
| 12   | An error of the API with a code that this version of the CLI does not know yet                             |

Codes 3 to 10 are the codes of the [API's errors](/docs/rest-api/#errors). If the API adds a code,
an older CLI exits with 12 and prints the error as it does for the other codes. New exit codes may
come; an exit code never changes its meaning.

## Limits

Each command is one call of the API and counts toward the same daily limits as a call of the MCP
server or of the REST API.
