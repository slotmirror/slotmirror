# AGENTS.md

Guidance for AI coding agents (Codex, Claude Code, Cursor, Copilot and others) working on this
repository. Humans: see [CONTRIBUTING.md](CONTRIBUTING.md).

## What this is

slotmirror mirrors busy blocks between Microsoft 365 and Google calendars. It runs as one
Cloudflare Worker on the Workers Free plan and is self-hosted: every deployment holds its own OAuth
tokens. Privacy is the product: by default only "Busy" crosses from one calendar to another.

## Commands

```sh
pnpm install
pnpm dev               # wrangler dev on http://localhost:8787
pnpm db:migrate:local  # apply D1 migrations to the local database
pnpm check             # format check, lint, typecheck, tests: run before every commit
pnpm test              # Vitest inside the Workers runtime
pnpm suite             # scenario suite against the simulated calendars, see suite/README.md
pnpm suite:model       # random sequences against the real AccountSync, warn mode in CI
pnpm mcp:cpu           # CPU time of /mcp requests in workerd, cold and warm, see scripts/README.md
pnpm knip              # dead code report (warn mode in CI)
pnpm cf-typegen        # regenerate worker-configuration.d.ts after changing wrangler.jsonc
pnpm openapi:generate  # rewrite src/api/openapi.json after changing the operation catalog
pnpm cli:types         # rewrite cli/src/client/api.gen.ts after changing src/api/openapi-all-writes.json
```

Local secrets live in `.dev.vars` (copy `.dev.vars.example`). Never commit `.dev.vars`.

## Layout

| Path                              | Content                                                                                                           |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `src/index.tsx`                   | Hono app: middleware, pages, webhooks, cron handler                                                               |
| `src/routes/`                     | Route groups (OAuth in `auth.tsx`)                                                                                |
| `src/api/operations.ts`           | The operation catalog: each API read once, with permission, schemas and handler                                   |
| `src/api/authenticate.ts`         | Bearer authentication for every API: personal tokens and OAuth access tokens                                      |
| `src/api/rest.ts`                 | REST API `/api/v1`: GET per read, the write's own method per write, problem+json                                  |
| `src/api/errors.ts`, `invoke.ts`  | Error catalog and call path (limits, row count) that MCP and REST share                                           |
| `src/api/openapi.ts`              | OpenAPI 3.1 documents, one per write flag set; `openapi:generate` writes all four                                 |
| `cli/`                            | The `slotmirror` CLI (npm package `slotmirror`, Node 22+, no dependencies); `cli/src/client/` is the typed client |
| `src/mcp.ts`, `src/read-model.ts` | MCP endpoint: protocol, and the fields that tools may show                                                        |
| `src/mcp-sync-control.ts`         | MCP tools that change the sync: trigger_sync, pause_rule, resume_rule                                             |
| `src/event-writes.ts`             | create_event, update_event, delete_event: arguments, calendar opt-in, audit                                       |
| `src/event-write-ledger.ts`       | Replay records of event writes (24 h per `requestId`) and the write request shape                                 |
| `src/event-write-cap.ts`          | The daily cap of event writes per user in `api_usage`                                                             |
| `src/rule-control.ts`             | Pause, resume and sync requests, for the rules page and the sync control tools                                    |
| `src/permissions.ts`              | Actions, roles and credentials as a permitkit policy; `can` decides through it                                    |
| `src/availability.ts`             | Free/busy and free time from event times: pure, no I/O                                                            |
| `src/mcp-availability.ts`         | MCP tools `get_free_busy` and `find_free_time`: arguments, reads, answers                                         |
| `src/api-tokens.ts`               | Personal API tokens: hashes, expiry, the daily limit of tool calls                                                |
| `src/mcp-oauth.ts`                | OAuth for MCP: metadata, client registration, codes, grants, signed access tokens                                 |
| `src/account-sync.ts`             | `AccountSync` Durable Object, one per connected account: tokens, mappings, alarms                                 |
| `src/telemetry.ts`                | Logger, spans and request context behind a port; adapters in `src/runtime/`                                       |
| `src/warm-up.ts`                  | Runs the shared parts of an `/mcp` request at module load, for the CPU limit of the first one                     |
| `src/error-fields.ts`             | What a log may hold of an error: name, safe code and message, stack frames                                        |
| `src/offboarding.ts`              | Removing accounts and users: rule holds, jobs, retirement                                                         |
| `src/cleanup.ts`                  | Tombstones of offboarding jobs: end state and the blocks left per calendar                                        |
| `src/providers/`                  | Microsoft Graph and Google Calendar clients, plain `fetch`                                                        |
| `src/access.ts`, `src/users.ts`   | Orgs, users, roles, access policy                                                                                 |
| `src/i18n/`                       | Message catalogs. `en.ts` defines the shape; every locale must match it                                           |
| `src/pages/`                      | Server-rendered Hono JSX pages                                                                                    |
| `migrations/`                     | D1 migrations (registry: orgs, users, accounts, calendars, rules, runs)                                           |
| `test/`                           | Vitest tests with `@cloudflare/vitest-plugin`                                                                     |
| `suite/`                          | Scenario suite: frozen list in `v1/`, own oracle, drivers. Not in the Worker                                      |
| `public/`                         | Static sources: CSS, scripts, fonts, icons. Served via `dist/public`                                              |
| `scripts/asset-manifest*.mjs`     | Asset build: minify, hashed names, `dist/public`, manifest                                                        |
| `design/`                         | Logo and design assets                                                                                            |

## Rules

- **Free plan limits are design constraints.** 10 ms CPU and 50 subrequests per invocation. Split
  work into small steps (one rule direction per Durable Object alarm). Do not add a dependency or
  loop that assumes the Paid plan.
- **Privacy.** Never log or store event titles, descriptions, attendees or locations unless a rule
  explicitly asks for that detail level. The audit log stores IDs and times, not content. Never
  log tokens.
- **Log through `log` from `src/telemetry.ts`, never `console`.** Use a dotted event name in lower
  case (`"calendars.list_failed"`), scalar fields, and the caught value as the third argument:
  `log.error("removal.failed", { ruleId }, error)`. The logger keeps only `errorFields(error)`.
  Log IDs of slotmirror, not remote calendar IDs: a Google calendar ID is often an email address.
  `test/log-hygiene.test.ts` checks the event names and that no raw error reaches a log. A call
  into `AccountSync` passes `carrier()` as its last argument, so that the instance logs with the
  caller's request ID.
- **Migrations are additive.** Add tables and columns. Do not drop or rename anything. Do not add
  `NOT NULL` without a default. The previous Worker must run on the new schema, because migrations
  run before the code and do not run backward. See `website/src/content/docs/docs/updating.md`.
- **MCP and the REST API read by default. A write needs its own scope (`sync:write` or
  `events:write`). Writes never touch blocks that slotmirror wrote, except a pause that removes the
  copies of its own rule.** The read tools read D1 only, except `list_events` (`src/mcp-events.ts`) and
  `get_free_busy` and `find_free_time` (`src/mcp-availability.ts`): they read calendars through each
  account's `AccountSync` instance (`readCompareEvents`, `readEventTimes`), never with a token or
  provider call of their own. `list_events` reads only for a credential whose user allowed events
  while `MCP_EVENTS_ENABLED=1`. The free/busy tools read only for a credential whose user allowed
  free/busy or events while `MCP_FREEBUSY_ENABLED=1`, and answer with times only. The sync control
  tools (`src/mcp-sync-control.ts`) exist only with `MCP_SYNC_WRITE_ENABLED=1`. They write D1
  through the functions that the rules page calls, and ask the target account's `AccountSync`
  instance for a sync or a removal; no provider call runs in the request. The event writes
  (`src/event-writes.ts`) exist only with `MCP_EVENTS_WRITE_ENABLED=1` and `MCP_EVENTS_ENABLED=1`,
  for a credential with `events:write`, and only in a calendar whose owner opened it on the
  Calendars page (`calendars.events_write`; never settable through the API). An update or a delete
  takes its calendar from the signed event ID, and the Worker checks that calendar's opt-in before
  it asks the account's `AccountSync` (`writeEvent`); the provider call runs there, in `client()`.
  They never send attendees, never change a series master, an event with attendees or a block, keep
  their IDs out of `rememberWrites()`, and audit IDs and times only. The endpoint takes the user
  from the bearer token, never from a cookie or an argument. Name each field in `src/read-model.ts`; never pass on a row, `rules.options`
  or an audit `detail`. Every query has an upper bound: D1 refuses all queries of a deployment at its
  daily limit, also those of the sync. Tool calls are charged with the rows they read
  (`src/d1-rows.ts`). Tool handlers hold no SQL: each query is a function in `src/read-model.ts`,
  `src/api-tokens.ts`, `src/audit.ts`, `src/mcp-oauth.ts` (OAuth clients and grants) or
  `src/rule-control.ts` (pause, resume and sync requests), so that a later hosting adapter can
  replace D1.
- **Recurring events are read per occurrence** (Graph `calendarView`, Google `singleEvents=true`).
  Never sync series masters.
- **Provider calls go through `client()` in `AccountSync`.** It runs them one at a time, because
  Outlook allows four concurrent requests per mailbox and one `$batch` uses all four. Do not call
  `calendarClient()` directly or start provider calls in parallel. On 429 or 503, and on Google's
  403 `rateLimitExceeded`, wait for `Retry-After` through the alarm, never inside the invocation
  (`src/sync/throttle.ts`).
- **Every provider `fetch` goes through `providerFetch()`** (`src/providers/provider-fetch.ts`). A
  call without a deadline holds the provider queue of its account. A test fails on a bare `fetch`.
  The one exception is the operator webhook in `src/alerts.ts`, which has its own deadline.
- **Plain `fetch` for Graph and Google.** No `googleapis`, MSAL or Graph SDK: they do not fit
  workerd or the bundle.
- **No Node-only APIs.** Use Web Crypto, `fetch`, `TextEncoder`.
- **Every user-facing string goes through `src/i18n/`.** Add the key to `en.ts` and every other
  catalog; a test fails if catalogs differ.
- **Assets are built.** `wrangler.jsonc` serves `dist/public` (gitignored), not `public/`. `pnpm
  assets:generate` minifies the CSS and JS of `public/next` with esbuild (`vendor/` stays as it is)
  and puts the content hash into the file name (`base.<hash>.css`). `public/_headers` makes
  `/next/*` immutable, which is safe only because of that. Use `asset()` for every URL under
  `/next`; never write a bare name. Run `pnpm assets:generate` after any change in `public/`; `wrangler
  dev` and `wrangler deploy` run it too. `pnpm assets:check` fails if `src/asset-manifest.ts` is stale.
  Size budgets measure the built files: `test/perf-budget.node.test.ts`.
- **Page addresses come from `appPath()`** (`src/app-base.ts`), never from a typed `/next/...`.
  The Overview is `/`; the pages are `/mirroring`, `/calendars`, `/activity`, `/admin` and `/tokens`.
  The shell sets `html[data-app-base]` for the scripts. `/next/<file>.<hash>.<ext>` is an asset URL
  (`asset()`), not a page: a page redirect must never match it. A page router installs its own
  `appGuard`; never `use("*")` it on the whole app, because `/` is also the sign-in page.
- **Light and dark everywhere** in the UI. Colours are `light-dark()` tokens in
  `public/next/base.css`; use no raw colour values, and check every UI change in both modes.
- **Tests first for sync logic.** Every change to the sync engine needs a test, including the
  recurring-event matrix.

## Commits and pull requests

- Conventional Commits, enforced by commitlint: `type(scope): description`, lowercase description,
  header and body lines at most 100 characters.
- Types: `feat`, `fix`, `docs`, `refactor`, `test`, `build`, `ci`, `chore`, `perf`.
- Do not add `Co-Authored-By` trailers.
- Pull requests are squash-merged; the PR title becomes the commit message and must follow the same
  format.
