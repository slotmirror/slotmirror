# slotmirror

Command line client for the REST API of a [slotmirror](https://github.com/slotmirror/slotmirror)
deployment. slotmirror mirrors busy blocks between Microsoft 365 and Google calendars. This command
shows your accounts, calendars, rules, sync status, free and busy times and events. Where the
deployment offers it, it also starts syncs, pauses rules and writes events.

Tables are for people. `--json` prints the answer of the API unchanged, for scripts and agents.

## Install

Needs Node.js 22 or later.

```sh
npm install --global slotmirror
slotmirror --help
```

## Sign in

```sh
slotmirror login --url https://sync.example.com
```

For scripts, CI and machines without a browser, set `SLOTMIRROR_URL` and `SLOTMIRROR_TOKEN` (a personal
token from the **API tokens** page of your deployment). The command sends the token over HTTPS only,
and over plain HTTP only to your own machine. It never prints a token.

The full reference, with every command, option and exit code, is in the
[command line documentation](https://slotmirror.com/docs/cli/).

## Typed client (experimental)

The package exports the typed REST client that the command uses:

```ts
import { createClient } from "slotmirror/client";
```

It has no dependencies and uses only `fetch`, so it runs in any runtime. Its API can change in any
release before 1.0.

## License

AGPL-3.0-only.
