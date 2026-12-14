---
title: MCP server
description: Let an AI agent read your accounts, rules, sync status and, if you allow it, your free and busy times and your events, or control the sync, over the Model Context Protocol.
---

slotmirror has an optional MCP server. An agent such as Claude Code can then answer
"Is my sync running, and if not, why?". By default it reads and cannot change anything. It reads no
calendars and sees no event content. An operator can also offer
[`get_free_busy` and `find_free_time`](#free-and-busy-times), which answer "When am I free for an
hour this week?" across all your accounts from times only, [`list_events`](#calendar-events),
which answers "What is on my calendar today?", [sync control](#sync-control), which lets an
agent start a sync and pause or resume a rule, and [event writes](#event-writes), which let an agent
create, change and delete events in calendars that you open for it. Each works only for the tokens
and apps that you allow, and no one implies another, except that event access includes free/busy.

The server is off by default. While it is off, `/mcp`, `/tokens` and the OAuth endpoints answer 404.

## Turn it on

1. Set the variable `MCP_ENABLED` to `1`.
2. Apply the migrations, as for every [update](/docs/updating/).
3. Optional: set `MCP_FREEBUSY_ENABLED` to `1` to offer
   [`get_free_busy` and `find_free_time`](#free-and-busy-times).
4. Optional: set `MCP_EVENTS_ENABLED` to `1` to offer [`list_events`](#calendar-events).
5. Optional: set `MCP_SYNC_WRITE_ENABLED` to `1` to offer [sync control](#sync-control). It is off
   by default.
6. Optional: set `MCP_EVENTS_WRITE_ENABLED` to `1`, together with `MCP_EVENTS_ENABLED`, to offer
   [event writes](#event-writes). It is off by default.

## Connect a client

The endpoint is `https://<your deployment>/mcp`. Each deployment has its own. A client connects in
one of two ways.

### With your sign-in (OAuth)

Add the endpoint in the client without a token. Clients that follow the MCP authorization spec,
such as Claude Code, then open slotmirror in the browser. The client must use an HTTPS redirect, or
HTTP on `127.0.0.1` or `localhost`; a client with its own URL scheme cannot connect yet. You sign in as
usual and allow the app to read. The client gets its own tokens; you copy nothing.

```sh
claude mcp add --transport http slotmirror https://sync.example.com/mcp
```

In Claude Code, run `/mcp` once to sign in. Connected apps appear under **API tokens**, where you can
disconnect them.

In the Claude apps (web, desktop, mobile), add a custom connector with the endpoint as its URL and
leave the OAuth fields empty. Claude registers itself and opens the consent page. The deployment
must be reachable from the internet over HTTPS, because Claude connects from its own servers. These
apps cannot send a personal token, so they always use OAuth.

### With a personal token

For a script, or a client without OAuth: open **API tokens** in the app and choose **New token**. It is
shown once. Tick **Also read when I am busy or free** if the token is for `get_free_busy` and
`find_free_time`, and **Also read my calendar events** if it is for `list_events`; a token cannot
gain either later. Clients send the token in the `Authorization` header, never in the URL:

```sh
claude mcp add --transport http slotmirror https://sync.example.com/mcp \
  --header "Authorization: Bearer sm_pat_..."
```

## Tools

| Tool              | Answer                                                                  |
| ----------------- | ----------------------------------------------------------------------- |
| `list_accounts`   | Connected accounts, and whether one needs reconnecting                  |
| `list_calendars`  | Calendars of the accounts: default, source, writable                    |
| `list_rules`      | Rules: source, target, detail level, buffers, which filters are on      |
| `get_sync_status` | For each rule: state of the last run, its changes, blocks in the target |
| `list_events`     | Events of all source calendars in a window. Only if allowed, see below  |
| `get_free_busy`   | Busy times of all source calendars in a window. Only if allowed         |
| `find_free_time`  | Free stretches of a given length in a window. Only if allowed           |

A rule is one direction, so `blocks` is the count for that direction. It is the result of the last
run inside the rule's sync window, not a live count of the calendar. `blocksExact` is false if the
run left work open, a later run failed, the rule is off, or an account needs reconnecting.

| State       | Meaning                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------ |
| `ok`        | The last run finished.                                                                     |
| `partial`   | The last run left work open. `remaining` counts it.                                        |
| `error`     | The last run failed, or some blocks failed. See `code` and `failed`.                       |
| `paused`    | The rule is off.                                                                           |
| `reconnect` | The source or target account needs reconnecting, so the rule does not run.                 |
| `stale`     | The last run was fine, but no run followed for 3 hours. The sync stopped without an error. |
| `unknown`   | The recent log holds no run of the rule. This does not mean it is healthy.                 |

For `error`, `code` names the reason of a failed run, and `aborted` means that the run stopped at a
platform limit. `failed` counts blocks that failed in a run that otherwise finished. An answer lists
at most 200 rules or 100 accounts and sets `truncated` if more exist.

## Free and busy times

`get_free_busy` returns when you are busy across all source calendars of all your connected
accounts, for a time window. `find_free_time` returns where a meeting of a given length fits. Both
answer with times only: no title, location, attendee or calendar name. They exist only if both are
true:

- The operator set `MCP_FREEBUSY_ENABLED=1`. Without it, no token or app sees the tools, also one
  that you allowed earlier. They do not need `MCP_EVENTS_ENABLED`.
- You allowed them for this credential: the box **Also read when I am busy or free** when you
  create a token, or on the consent page when you connect an app. Both boxes start unticked. A
  token or app that may read events may read free and busy times too.

Arguments of both tools, all optional:

| Argument       | Meaning                                                                                               |
| -------------- | ----------------------------------------------------------------------------------------------------- |
| `start`, `end` | A date (`2026-05-04`, midnight in `timeZone`) or a date and time with an offset                       |
| `timeZone`     | IANA zone for dates, working hours and the times in the answer. Default: your working hours, else UTC |
| `accounts`     | Only these accounts, by ID or address                                                                 |
| `calendars`    | Only these calendars, by name or ID                                                                   |

`find_free_time` also takes:

| Argument               | Meaning                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| `durationMinutes`      | Required. The length of the meeting, 5 to 480 minutes                                    |
| `workStart`, `workEnd` | Working hours in `timeZone`, as `HH:MM`; `workEnd` may be `24:00`. Both or neither       |
| `workDays`             | Only these weekdays: `mon`, `tue`, `wed`, `thu`, `fri`, `sat`, `sun`. Default: every day |

Without a window, the answer covers today. A window is at most 31 days long. Without working hours,
free time can lie at any hour. Working hours follow the local clock on days when the clocks change:
09:00 stays 09:00, and a time that does not exist that night moves forward by the change.

`busy` lists the busy times of all calendars together, joined where they overlap or touch, sorted
by start. `free` lists each free stretch of at least `durationMinutes` as a whole: a meeting fits
anywhere inside it. Times carry the offset of `timeZone`, and `end` is exclusive.

What counts as busy: every event that shows as busy, tentative, out of office, working elsewhere or
unknown. Only two kinds do not count: events that show as free, and events that you declined.

- **All-day events** count by how they show: a day out of office is busy, a holiday that shows as
  free is not. The day runs from midnight to midnight in `timeZone`, also on days when the clocks
  change.
- **Blocks that slotmirror wrote** count too. A block and its event hold the same time, which
  counts once. A block also keeps you busy when the call does not read its event: one left out by
  `accounts` or `calendars`, one in `errors`, or one past the limit of calendars.
- **Private events** count with their time, as all others. A calendar that cannot be read stands in
  `errors`, as for `list_events`; its busy time is missing, so `free` may hold it. One call reads up to
  25 calendars and returns up to 500 stretches; `calendarsTruncated` and `truncated` say when more
  exist. The tools read through the same queue and cache as `list_events`, and get only the times of
  the events from it. A call counts as one tool call toward the [limits](#limits).

## Calendar events

`list_events` returns the events of all source calendars of all your connected accounts for a time
window, merged and sorted by start. It exists only if both are true:

- The operator set `MCP_EVENTS_ENABLED=1`. Without it, no token or app sees the tool, also one that
  you allowed earlier.
- You allowed it for this credential: the box **Also read my calendar events** when you create a
  token, or the box on the consent page when you connect an app. Both start unticked. Tokens and
  apps from before this tool never read events. The token page marks those that do.

Arguments, all optional:

| Argument         | Meaning                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------ |
| `start`, `end`   | A date (`2026-05-04`, midnight in `timeZone`) or a date and time with an offset            |
| `timeZone`       | IANA zone for dates and for the times in the answer. Default: your working hours, else UTC |
| `accounts`       | Only these accounts, by ID or address                                                      |
| `calendars`      | Only these calendars, by name or ID                                                        |
| `query`          | Only events whose shown title or location contains this text                               |
| `includeMirrors` | Also list the blocks that slotmirror wrote                                                 |

Without a window, the answer covers today. A window is at most 31 days long.

Each event names its account and calendar, and has `title`, `location`, `start`, `end`, `allDay`,
`showAs`, `private`, `declined`, `recurring` (one occurrence of a series) and `mirror`. Times carry
the offset of `timeZone`; all-day events have dates, and `end` is exclusive.

What the tool leaves out:

- **Private events** show only their time and status: `title` and `location` are null, and `query`
  cannot find them by title.
- **Org accounts** show no more than `MAX_DETAIL_TO_EXTERNAL` allows, because the agent counts as
  outside the org. With the cap `busy`, their titles are null too.
- **Blocks that slotmirror wrote** are left out, or every mirrored meeting would show twice. Set
  `includeMirrors` to see them, with `mirror: true`.
- **Bodies, attendees and online meeting links** never leave. The same meeting in two accounts shows
  twice: the accounts share no ID that would identify it safely.
- **Links in a title or location** go, with the whole word that holds them, because a meeting link
  often holds its passcode. A word shaped like a host and a path, such as `Node.js/React`, goes
  too, and so do words that only a tab or line break joins to a link, or that form one together:
  `Abt.` and `IT/Recht` on two lines read as a host and a path. Every run of white space
  turns into one space. A title or location longer than 2,000 characters is cut. The word at the
  cut goes, with every word that only a tab or line break joins to it: the rest ends in `…`, or
  the field is null if no word remains. The filter removes links, not passcodes or meeting codes
  written as plain words, such as `Passcode: 123456` or a meeting code on its own.
- **Calendars that are no source calendar** are not read. Turn a calendar on as a source in the
  panel of its account on **Calendars** to include it.

A calendar that cannot be read stands in `errors` with a code: `reconnect`, `throttled` (with
`retryAfterSeconds`), `gone` or `failed`. The events of the other calendars are still complete. One
call reads up to 25 calendars and returns up to 500 events; `calendarsTruncated` and `truncated` say
when more exist. With `accounts` or `calendars`, the limit of 25 counts only the calendars that
match, and `calendarsTruncated` is also set if more than 200 calendars had to be checked.

The tool reads through the same queue as the sync, one provider call per account at a time. While a
provider throttles an account, the tool makes no call for it and reports `throttled`, so that an
agent never extends the wait of the sync. A call counts as one tool call toward the
[limits](#limits).

## Sync control

Sync control is off by default. With `MCP_SYNC_WRITE_ENABLED=1`, three tools can change the sync:

| Tool           | What it does                                                                           |
| -------------- | -------------------------------------------------------------------------------------- |
| `trigger_sync` | Asks for a sync soon: of one rule (`ruleId`), or of all rules that are on              |
| `pause_rule`   | Turns one rule off (`ruleId`). Removes the blocks it wrote unless `keepCopies` is true |
| `resume_rule`  | Turns one paused rule on again (`ruleId`) and asks for a sync                          |

They exist only if both are true:

- The operator set `MCP_SYNC_WRITE_ENABLED=1`. Without it, no token or app sees the tools, also one
  that you allowed earlier.
- You allowed it for this credential: the box **Also start syncs, and pause or resume my rules**
  when you create a token, or the box on the consent page when you connect an app. Both start
  unticked. A token or app that may only read never gets this, also one that reads events. The token
  page marks those that may.

What the choices of `pause_rule` do:

- `keepCopies` false, the default: slotmirror removes the blocks that this rule wrote into its
  target calendar, in the background. A resume before the removal starts keeps them; a resume
  later writes them again.
- `keepCopies` true: the blocks stay in the target calendar and keep showing as busy, but no longer
  follow changes in the source. This is what **Pause** on the **Rules** page does.

A pause on a rule that is paused already changes nothing, except that `keepCopies` false still
removes its blocks. A resume of a rule that runs changes nothing.

A pause and a resume are the same change as on the **Rules** page: the same permission, the same
entries on **Activity**. None of the tools waits for Microsoft or Google: the answer says what was
requested, and the sync or removal runs a moment later. `get_sync_status` shows the result.

`trigger_sync` asks at most 25 accounts and sets `truncated` if more rules exist. A user can request
a sync once a minute; an earlier request gets a tool error with the seconds to wait. A request for an
unknown rule, or of a user without a rule that is on, does not count toward that minute. A resume
that turns a rule on uses the same minute: within a minute of the last request, the rule still turns
on, but `syncRequested` is false and the next scheduled sync writes its blocks. Each call counts as
one tool call toward the [limits](#limits).

## Event writes

Event writes are off by default. With `MCP_EVENTS_WRITE_ENABLED=1` and `MCP_EVENTS_ENABLED=1`,
three tools can write events:

| Tool           | What it does                                                             |
| -------------- | ------------------------------------------------------------------------ |
| `create_event` | Creates one event without attendees and without recurrence in a calendar |
| `update_event` | Changes one event or one occurrence of a series (`eventId`)              |
| `delete_event` | Deletes one event or one occurrence of a series (`eventId`)              |

They write only if all of these are true:

- The operator set both variables. Without them, no token or app sees the tools, also one that you
  allowed earlier.
- You allowed it for this credential: the box **Also create, change and delete events** when you
  create a token, or the box on the consent page when you connect an app. Both start unticked. No
  token or app from before gets it, also one that reads events or controls the sync.
- You opened the calendar for writes: the switch under **Event writes by agents** in the panel of
  its account on **Calendars**. All calendars start closed, and only calendars that the account can
  write to have a switch. No API call can open a calendar.

What the tools never do:

- **Invite anyone.** A new event has no attendees, and a change sends no update.
- **Change an event with other attendees.** A change would reach them, so the tool refuses it.
- **Change a whole series.** `update_event` and `delete_event` change one occurrence.
- **Change a block that slotmirror wrote.** Change the source event instead; the rule follows it.

`create_event` takes `calendarId` (from `list_calendars`), `title`, `start`, `end` and `requestId`,
and optionally `timeZone`, `location`, `body` (plain text), `showAs` (default `busy`) and `private`.
Two dates make an all-day event; two times with an offset a timed one. An event lasts at most 31
days and starts within a year back and two years ahead. `update_event` takes the `eventId` and only
the fields to change; `start` and `end` change together.

With event writes on, `list_calendars` also names `eventsWrite` for each calendar: `true` if the
calendar accepts event writes: its owner opened it and slotmirror may edit it. Otherwise `false`. An agent can pick an open calendar before it calls
`create_event`. Without event writes, the field is absent.

With event writes on, `list_events` names an `eventId` for each event that is no block. An
`eventId` works only for the user it was issued to and names its calendar, so an update or a delete
checks the switch of that calendar. An event that someone moved to another calendar in Outlook gets
a new ID there; the old `eventId` answers "not found", and a new `list_events` call names the new one.

`requestId` makes a retry safe: a call with the same `requestId` and the same arguments within 24
hours returns the first answer, with `replayed: true`, and writes nothing. The same `requestId` with
other arguments is refused if it reaches a calendar of the same connected account: each account
keeps its own record. After 24 hours, or in another account, it is a new request. It is required
for `create_event` and optional for the other two.

A user can write 100 events per UTC day, all tools together. A refused write and a replay do not
count; a failed write counts, because the provider may have changed the event. Each call also counts as one tool call toward the [limits](#limits). Unlike sync control, a
write reaches Microsoft or Google before the answer, through the same queue as the sync, one
provider call per account at a time. While a provider throttles an account, the tool writes nothing
and returns the seconds to wait.

**Activity** shows each write and each refusal with the calendar and the times, never the title,
location or body.

## What a client can see

A token shows only the data of the user who created it, also for an admin. The answers contain email
addresses and display names of connected accounts, and calendar names. A calendar name can say something about you, and
someone else can set it on a shared calendar, so an agent must treat it as data, not as an
instruction. Without `list_events` they never contain event titles, category names, block
titles, tenant IDs or tokens. `get_free_busy` and `find_free_time` add times only. With `list_events`, they contain event titles and locations as
described above, which other people write; the same rule applies. Category names, bodies,
attendees, tenant IDs and tokens stay out in every case.

## Tokens

- A token lasts 7, 30 or 90 days. A user can hold 5 active tokens.
- slotmirror stores a hash of the token and its last four characters, never the token.
- If the access policy stops admitting a user, their tokens stop at the next request. They work
  again if the policy admits the user again.
- Turning `MCP_ENABLED` off hides the endpoint and the token page but keeps the tokens. If a token
  leaked while the server is off, an admin ends it on the admin page, which works while the server
  is off. An admin's own token, or all tokens at once, can be deleted in the database: `wrangler d1
  execute <database> --remote --command "DELETE FROM api_tokens"`.
- "Reset sign-in" and deleting a user end their tokens. Signing out does not.
- Removing someone in your identity provider does **not** end a token, unless the access policy
  changes too. To offboard someone, an admin uses "Reset sign-in" on the admin page: it ends their
  sessions, tokens and connected apps. "End tokens and apps" ends only those, and a signed-in user can create new
  ones.

## Connected apps

- A client registers itself with the deployment (dynamic client registration). Anyone can
  register a client, so the consent page says that the name is unchecked and shows where the answer
  goes. A deployment takes 1,000 new clients a day, and 30 from one network address (an IPv6 /64 counts as
  one). Someone with many addresses can use up the day's registrations; apps that are registered
  already keep working, new ones wait until 00:00 UTC. Each registration writes about a dozen database rows, so
  a full day of them takes about a tenth of D1's daily writes. The count keeps
  a keyed hash of the address, not the address. A client that never connects is deleted with a later registration after 30 days, one that
  connected once 180 days after its last connection.
- If an app sends a request that slotmirror cannot take, the error shows on slotmirror's page. Only
  your decision, allow or deny, goes back to the app.
- The consent buttons wait a moment until the page is visible, so that a click meant for another
  window does not allow an app.
- An app reads with an access token that lasts one hour and renews it with a refresh token. Each
  renewal replaces the refresh token. If an older refresh token comes back within its own 30 days,
  the connection ends, because someone copied it. Only the token just before the current one has 30 seconds of grace,
  for two renewals that raced.
- A connection lasts at most 90 days, then you allow the app again. A user can connect 10 apps.
- Disconnecting on the **API tokens** page, "Reset sign-in", "End tokens and apps" and deleting the user
  end connections at once. The access policy stops them as it stops tokens.
- Redirects must use HTTPS, or HTTP on `127.0.0.1` or `localhost` for apps on your computer.

## Limits

A user can make 1,000 tool calls per UTC day, which may read 200,000 database rows. All users
together can make 5,000 calls a day, and these calls may read 1,000,000 rows: a fifth of what D1
allows on the Free plan, for reads and for writes. So one user cannot close the server for the
others. A call reads 10 to about 5,000 rows, depending on rules, accounts and the log, and
writes four rows. It reserves 6,000 rows before it reads and returns the rest afterwards, so
parallel calls cannot pass the budget together. After a limit, each call returns a tool error that
names the limit and says when it resets, so the agent can tell you. D1 refuses every query of a
deployment at its daily limit, also those of the sync; these limits keep agents in a loop away from
that point. A refused call, the handshake and listing the tools are not counted. Each reads a few
rows, and Cloudflare allows 100,000 requests a day on the Free plan. A token also records its
last use, at most once an hour, which is one more write per token and hour. The limits belong to the
deployment, not to an organisation.

A rule that you turn on again, or whose account you reconnect, can show `stale` until its next run,
within about an hour.

## Protocol

The server speaks MCP over Streamable HTTP, revisions 2026-07-28, 2025-11-25 and 2025-06-18. Each
request gets one JSON answer, without a session. Every tool publishes an `outputSchema`, and its
answer matches it. The read tools carry `readOnlyHint: true`; the sync control tools and the event
writes carry `readOnlyHint: false`, and `pause_rule` and `delete_event` also
`destructiveHint: true`.
