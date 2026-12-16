---
title: Command line
description: Read your accounts, calendars, rules, sync status, free and busy times and events, and start syncs, pause rules and write events, from a terminal or a script with the slotmirror command.
---

The `slotmirror` command works with a deployment through its [REST API](/docs/rest-api/). It shows your
accounts, calendars, rules, the sync status and, if you allow it, your free and busy times and your events.
Where the deployment offers it, it also starts syncs, pauses and resumes rules, and creates, changes and
deletes events ([Changes](#changes)). Tables are for people; `--json` prints the answer of the API unchanged, for scripts and
agents.

## Install

The command needs Node.js 22 or later.

After the first release, install it from npm:

```sh
npm install --global slotmirror
slotmirror --help
```

The package is not on npm yet. Until then, build it from a clone of the repository:

```sh
pnpm install
pnpm --filter slotmirror build
node cli/dist/bin.js --help
```

## Sign in

The command needs the address of your deployment and a token. There are two ways to give it one:

- `slotmirror login` signs you in through the browser and keeps the sign-in in the system keychain.
  Use it on your own computer.
- `SLOTMIRROR_URL` and `SLOTMIRROR_TOKEN` hold the address and a personal token from **API tokens**.
  Use them for scripts, CI, agents and machines without a browser, such as a server over SSH.

```sh
export SLOTMIRROR_URL=https://sync.example.com
export SLOTMIRROR_TOKEN=sm_pat_...
```

The API must be on for the deployment (`MCP_ENABLED=1`). The token goes over HTTPS only; plain HTTP
works only for a deployment on your own machine, such as `http://localhost:8787`. The command never
prints a token and follows no redirect, so that the token goes only to the address you set.

If `SLOTMIRROR_TOKEN` is set, the command uses it with `SLOTMIRROR_URL` and reads no keychain. Without
it, the command uses the stored sign-in of the address in `SLOTMIRROR_URL`, or, if that is not set
either, the sign-in of your last `slotmirror login`.
So without `SLOTMIRROR_TOKEN`, every command reads the stored sign-in. If the keychain or the
credentials file is locked or damaged, the command exits with 15. A locked macOS keychain can show
an unlock prompt, and the command waits up to 20 seconds for it. If macOS cannot show the prompt, for
example in an SSH session, or if you dismiss it, the CLI reports that the keychain could not be unlocked
or that the access was refused. It never reads that case as "no sign-in". If the prompt does not answer in
20 seconds, the command fails with exit 15. Unlock the keychain, use `--insecure-storage` or set `SLOTMIRROR_TOKEN`.

### Login

```sh
slotmirror login --url https://sync.example.com
```

The command opens the consent page of the deployment in your browser and prints its address, in case
no browser starts. It waits up to 5 minutes for your decision on `http://127.0.0.1` at a port that the
system picks. The sign-in is an OAuth grant of the deployment: it shows as "slotmirror CLI" next to
your API tokens, and you can end it there.

| Option               | Meaning                                                                              |
| -------------------- | ------------------------------------------------------------------------------------ |
| `--url`              | Address of the deployment. Required                                                  |
| `--write`            | Also ask for the write scopes that the deployment offers: sync control, event writes |
| `--insecure-storage` | Store the sign-in in a file instead of the keychain, see [Storage](#storage)         |

The consent page decides what the sign-in may do. Its boxes for free and busy times, events, sync
control and event writes start unticked, also with `--write`. The command prints the scopes that the
grant got.

The access token lasts one hour. A command renews it when less than a minute is left, so you do not
notice it. A grant lasts at most 90 days, or 30 days without use; then run `slotmirror login` again. A
new login to the same deployment ends the grant of the earlier one.

The browser and the command must run on the same machine, because the consent page sends its answer to
`127.0.0.1`. Over SSH, use `SLOTMIRROR_TOKEN`.

An answer on that port with the wrong `state` value, for example from a web page, is ignored and the
command keeps waiting. `--url` of `login` and `logout` takes the address of the deployment only; a path, query or
fragment is refused with exit 2.

Sign in only on a machine that you do not share with other users at the same time. While the browser
opens, other users of the machine can see the sign-in address in the process list, and could send an
answer of their own account to the waiting command.

### Storage

| System  | Where the sign-in goes                                                                                |
| ------- | ----------------------------------------------------------------------------------------------------- |
| macOS   | The login keychain, service `slotmirror`, through `/usr/bin/security`                                 |
| Linux   | The Secret Service (GNOME Keyring, KWallet) through `secret-tool`, from the package `libsecret-tools` |
| Windows | The Credential Manager (generic credential, target `slotmirror:<address>`) through `powershell.exe`   |

Each deployment has one entry, named by its address. Programs that run as your user can read it, as
with every keychain entry of a command-line tool. The token never stands in the argument list of a
process: it goes to `security`, `secret-tool` and `powershell.exe` on standard input. A keychain that does not answer
within 20 seconds, such as a locked keyring without a desktop session, fails the command.

On macOS, `security -i` can end a failed write with exit 0 and no message. So after each write the CLI reads
the item back and fails with exit 15 if the value is not there. That is one extra `security` call per
login, about 20 ms on a GitHub Actions macOS runner.

On Windows, the CLI starts Windows PowerShell 5.1 (`powershell.exe` in the Windows folder, part of every
Windows; PowerShell 7 is not needed). It calls the Credential Manager functions of Windows (`CredWriteW`,
`CredReadW`, `CredDeleteW`) from a short script, which PowerShell compiles at each call. Each call takes
about 0.5 to 1 second on a GitHub Actions Windows runner (6 calls took 3.2 s and 6.0 s in two runs); a
command makes one or two calls, so a keychain command is that much slower than on the other systems. The
Credential Manager holds at most 2560 bytes per entry. A sign-in over that limit is refused with exit 15,
and never cut.

Two Windows setups cannot use the Credential Manager, and the CLI says so instead of failing with a
code:

- PowerShell runs in constrained language mode, which AppLocker or Windows Defender Application Control
  (WDAC) turn on. In that mode `Add-Type` cannot compile the call to Windows. The script checks
  `$ExecutionContext.SessionState.LanguageMode` first.
- The session is a network logon, such as an SSH session that signed in with a key. Windows gives such a
  session no credential set, and the call fails with error 1312 (`ERROR_NO_SUCH_LOGON_SESSION`).

A login without `--insecure-storage` fails there with exit 15 and names the cause. Use
`--insecure-storage` or `SLOTMIRROR_TOKEN`. With `--insecure-storage`, the login and every later command
use the credentials file; they skip the Credential Manager, so they do not fail on it.

A keychain that cannot be used in the current session is skipped, not treated as an error, and the CLI
says so when it matters. `slotmirror logout` deletes the file copy, then warns that the
keychain may still hold a sign-in, which was not checked, removed or ended; it still exits 0. Run `logout` again in
a normal session, such as a local desktop session, to remove it. `login --insecure-storage` warns that the
keychain may still hold an old copy: a read prefers the keychain, so that copy would shadow the file in a
normal session. A command that finds no sign-in in the file adds that the keychain could not be read. Only a keychain that exists but is blocked in the session counts: a missing `secret-tool` gives no warning, because no sign-in can be there.

`--insecure-storage` puts the sign-in in `$XDG_CONFIG_HOME/slotmirror/credentials.json` (by default
`~/.config/slotmirror/credentials.json`; on Windows `%APPDATA%\slotmirror\credentials.json`). The
folder is readable only by you (0700), the file too (0600), but the file is not encrypted: anyone who
can read your files can use the sign-in. The command warns each time it uses the file. Without the
option, a missing keychain fails the login; the command never falls back to the file by itself.

### Logout

```sh
slotmirror logout                                   # the last sign-in
slotmirror logout --url https://sync.example.com
```

The command ends the grant at the deployment (token revocation, RFC 7009) and deletes the sign-in from
the keychain and from the credentials file. If the deployment cannot be reached, it deletes the sign-in
anyway and says so; the grant then ends by itself, or you end it next to your API tokens.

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

The commands that change something are in [Changes](#changes). All other commands only read.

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

## Changes

The write commands exist on a deployment only with their flag, and only a token that you allowed to
write may call them. Each one is one call of the API. A write that the deployment does not offer
exits with 6 or 7, and the message names the flag. A 404 is also the answer for a rule, calendar or
event that is not yours, so the message names both causes.

| Command                  | Does                                                            | Resource                             | Needs                        |
| ------------------------ | --------------------------------------------------------------- | ------------------------------------ | ---------------------------- |
| `sync [--rule ID]`       | Asks for a sync soon, of one rule or of all rules that are on   | `POST /api/v1/sync`                  | `MCP_SYNC_WRITE_ENABLED=1`   |
| `rules pause ID`         | Turns a rule off and removes its blocks, unless `--keep-copies` | `POST /api/v1/rules/{ruleId}/pause`  | `MCP_SYNC_WRITE_ENABLED=1`   |
| `rules resume ID`        | Turns a rule on again and asks for a sync                       | `POST /api/v1/rules/{ruleId}/resume` | `MCP_SYNC_WRITE_ENABLED=1`   |
| `events create`          | Creates an event in a calendar that is open for writes          | `POST /api/v1/events`                | `MCP_EVENTS_WRITE_ENABLED=1` |
| `events update EVENT_ID` | Changes the fields that you give                                | `PATCH /api/v1/events/{eventId}`     | `MCP_EVENTS_WRITE_ENABLED=1` |
| `events delete EVENT_ID` | Deletes an event                                                | `DELETE /api/v1/events/{eventId}`    | `MCP_EVENTS_WRITE_ENABLED=1` |

The event writes also need `MCP_EVENTS_ENABLED=1`, a calendar that you opened for event writes on
**Calendars**, and an event without other attendees and not part of a recurring series. The
[REST API](/docs/rest-api/#event-writes) lists the limits, such as 100 event writes a day and one sync
request a minute. `slotmirror events` shows the `EVENT ID` of each event while event writes are on.

The commands ask for no confirmation: they are for scripts and agents. `events delete` deletes at
once, and the calendar does not take it back. `rules pause` removes the blocks of the rule unless you
pass `--keep-copies`.

```sh
slotmirror sync --rule r1
slotmirror rules pause r1 --keep-copies
slotmirror events create --calendar CAL_ID --title "Focus" \
  --start 2026-12-15T09:00:00+01:00 --end 2026-12-15T10:00:00+01:00 --show-as busy
slotmirror events update EVENT_ID --title "Deep work" --no-private
slotmirror events delete EVENT_ID
```

### Event options

| Option                  | Body field     | Meaning                                                                                                                                                   |
| ----------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--calendar`            | `calendarId`   | `create` only, required: the ID that `slotmirror calendars` shows                                                                                         |
| `--title`               | `title`        | The title. Required for `create`                                                                                                                          |
| `--start`, `--end`      | `start`, `end` | A date and time with an offset, or two dates for an all-day event. Required for `create`; `update` changes both together                                  |
| `--time-zone`           | `timeZone`     | IANA zone that the calendar shows a timed event in                                                                                                        |
| `--location`            | `location`     | The location                                                                                                                                              |
| `--body`, `--body-file` | `body`         | The description, plain text. `--body-file PATH` reads a file, `--body-file -` reads standard input; one line break at the end is dropped. Use one of them |
| `--show-as`             | `showAs`       | `free`, `tentative`, `busy`, `oof` or `workingElsewhere`. Google knows busy and free                                                                      |
| `--private`             | `private`      | Marks the event private. `update` also takes `--no-private`                                                                                               |
| `--request-id`          | `requestId`    | See below                                                                                                                                                 |

An all-day event has no extra option: give two dates, such as `--start 2026-12-24 --end 2026-12-25`.
The API checks every value; the command only checks that required options are there and that
`update` changes something.

### Safe retries

`events create`, `events update` and `events delete` send a `requestId`. A retry with the same ID and
the same arguments within 24 hours returns the first answer and writes nothing. Without
`--request-id`, the command makes a new UUID and prints it on stderr before the call, so that you have
it even if the answer is lost:

```sh
$ slotmirror events delete EVENT_ID
slotmirror: request ID 3f2b9c1e-<rest of the UUID> To retry this call, pass --request-id 3f2b9c1e-<rest of the UUID>
```

After a network error (exit 11), run the same command again with that `--request-id`. A new ID
would delete or create twice. An answer that the first call produced has `replayed: true`.

## JSON

With `--json`, the command prints the body of the API's answer as the server sent it, followed by a
newline. The fields are the ones of the [REST API](/docs/rest-api/) and its OpenAPI document. An error
of the API is printed the same way, as its `application/problem+json` body, and the exit code names it.

```sh
slotmirror status --json | jq '.rules[] | select(.state != "ok")'
```

## Exit codes

| Code | Meaning                                                                                                                                                                          |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | The answer was printed                                                                                                                                                           |
| 1    | The address answered, but not as the slotmirror REST API, or redirected                                                                                                          |
| 2    | A wrong command, option or address, or no address: neither `SLOTMIRROR_URL` nor a sign-in                                                                                        |
| 3    | `invalid_arguments`: the API refused an option value, for example a wrong date                                                                                                   |
| 4    | `unauthorized`: no token, a token with a space or line break, an unknown token, or a sign-in that ended                                                                          |
| 5    | `forbidden`: an admin turned the API off for members, or the token may not read or write what the command needs                                                                  |
| 6    | `not_found`: the API or the resource is off on this deployment, a write is not offered, or the rule, calendar or event is not yours                                              |
| 7    | `method_not_allowed`: for a write, the deployment does not offer it                                                                                                              |
| 8    | `limit`: a daily limit is reached. The message names the seconds to wait                                                                                                         |
| 9    | `failed`: the server failed. Try again later                                                                                                                                     |
| 10   | `not_ready`: the deployment has not finished its setup                                                                                                                           |
| 11   | No answer: the address did not resolve, refused the connection or timed out                                                                                                      |
| 12   | An error of the API with a code that this version of the CLI does not know yet                                                                                                   |
| 13   | `conflict`: an event write is refused, for example for an event with attendees. The message names the `reason`                                                                   |
| 14   | `login` did not finish: declined in the browser, no answer within 5 minutes, an `iss` that names another server, or the deployment refused the registration or the code exchange |
| 15   | The keychain or the credentials file could not be read or written, or there is no keychain and no `--insecure-storage`                                                           |

Codes 3 to 10 and 13 are the codes of the [API's errors](/docs/rest-api/#errors). If the API adds a code,
an older CLI exits with 12 and prints the error as it does for the other codes. New exit codes may
come; an exit code never changes its meaning.

## Limits

Each command is one call of the API and counts toward the same daily limits as a call of the MCP
server or of the REST API.
