import { describe, expect, it } from "vitest";
import { ERROR_CODES, type Fetch } from "../src/client/index.ts";
import { environmentCredentials } from "../src/credentials.ts";
import { EXIT, PROBLEM_EXIT } from "../src/exit-codes.ts";
import { run } from "../src/run.ts";
import { plain } from "../src/table.ts";
import { fakeFetch, jsonAnswer, problemAnswer, TOKEN } from "./fake-fetch.ts";

const URL_OK = "https://sync.example.com";

interface Ran {
  code: number;
  stdout: string;
  stderr: string;
}

async function cli(
  argv: string[],
  fetch: Fetch,
  env: Record<string, string> = { SLOTMIRROR_URL: URL_OK, SLOTMIRROR_TOKEN: TOKEN },
): Promise<Ran> {
  let stdout = "";
  let stderr = "";
  const code = await run(argv, {
    credentials: environmentCredentials(env),
    fetch,
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
  });
  // No case prints the token, also not an error.
  expect(stdout + stderr).not.toContain(TOKEN);
  return { code, stdout, stderr };
}

const answering = (body: string) => fakeFetch(() => jsonAnswer(body)).fetch;

const ACCOUNTS = JSON.stringify({
  accounts: [
    {
      id: "acc-1",
      provider: "microsoft",
      email: "me@work.example",
      name: "Work",
      needsReconnect: false,
      calendars: 3,
    },
    {
      id: "acc-2",
      provider: "google",
      email: "me@example.com",
      name: "Private",
      needsReconnect: true,
      calendars: 1,
    },
  ],
  truncated: true,
});

const CALENDARS = JSON.stringify({
  calendars: [
    {
      id: "cal-1",
      accountId: "acc-1",
      name: "Calendar",
      default: true,
      source: true,
      writable: true,
    },
  ],
  truncated: false,
});

const RULES = JSON.stringify({
  rules: [
    {
      id: "rule-1",
      source: { accountId: "acc-1", calendar: "Calendar" },
      target: { accountId: "acc-2", calendar: "Busy" },
      enabled: true,
      detailLevel: "busy",
      daysAhead: null,
      bufferBefore: null,
      bufferAfter: 15,
      filters: null,
    },
  ],
  truncated: false,
});

const STATUS = JSON.stringify({
  rules: [
    {
      ruleId: "rule-1",
      enabled: true,
      state: "ok",
      at: "2026-12-08T07:00:00.000Z",
      changes: { create: 2, update: 1, delete: 0, unchanged: 40 },
      blocks: 43,
      blocksExact: false,
      blocksAt: "2026-12-08T07:00:00.000Z",
    },
    {
      ruleId: "rule-2",
      enabled: false,
      state: "paused",
      at: null,
      blocks: null,
      blocksExact: true,
      blocksAt: null,
    },
  ],
  truncated: false,
});

const EVENTS = JSON.stringify({
  start: "2026-05-04T00:00:00+02:00",
  end: "2026-05-05T00:00:00+02:00",
  timeZone: "Europe/Vienna",
  events: [
    {
      accountId: "acc-1",
      account: "me@work.example",
      calendar: "Calendar",
      title: null,
      location: null,
      start: "2026-05-04",
      end: "2026-05-05",
      allDay: true,
      showAs: "free",
      private: false,
      declined: false,
      recurring: false,
      mirror: false,
    },
    {
      accountId: "acc-1",
      account: "me@work.example",
      calendar: "Calendar",
      title: "Review\u001b[2J",
      location: null,
      start: "2026-05-04T09:00:00+02:00",
      end: "2026-05-04T10:30:00+02:00",
      allDay: false,
      showAs: "busy",
      private: true,
      declined: false,
      recurring: true,
      mirror: false,
    },
  ],
  errors: [{ accountId: "acc-2", calendar: "Home", code: "throttled", retryAfterSeconds: 30 }],
  truncated: false,
  calendarsTruncated: false,
});

const FREE_BUSY = JSON.stringify({
  start: "2026-05-04T00:00:00+02:00",
  end: "2026-05-05T00:00:00+02:00",
  timeZone: "Europe/Vienna",
  busy: [
    { start: "2026-05-04T09:00:00+02:00", end: "2026-05-04T10:30:00+02:00" },
    { start: "2026-05-04T13:00:00+02:00", end: "2026-05-04T14:00:00+02:00" },
  ],
  errors: [{ accountId: "acc-2", calendar: "Home", code: "reconnect" }],
  truncated: false,
  calendarsTruncated: true,
});

const FREE_TIME = JSON.stringify({
  start: "2026-05-04T00:00:00+02:00",
  end: "2026-05-05T00:00:00+02:00",
  timeZone: "Europe/Vienna",
  durationMinutes: 60,
  free: [
    { start: "2026-05-04T10:30:00+02:00", end: "2026-05-04T13:00:00+02:00" },
    { start: "2026-05-04T14:00:00+02:00", end: "2026-05-04T17:00:00+02:00" },
  ],
  errors: [],
  truncated: true,
  calendarsTruncated: false,
});

describe("human output", () => {
  it("prints accounts as a table and names a truncated answer on stderr", async () => {
    const ran = await cli(["accounts"], answering(ACCOUNTS));
    expect(ran).toEqual({
      code: 0,
      stdout: [
        "ID     PROVIDER   EMAIL            NAME     CALENDARS  STATE",
        "acc-1  microsoft  me@work.example  Work     3          ok",
        "acc-2  google     me@example.com   Private  1          reconnect",
        "",
      ].join("\n"),
      stderr: "The answer lists the first 2 accounts; more exist.\n",
    });
  });

  it("prints calendars, rules and status as tables", async () => {
    expect((await cli(["calendars"], answering(CALENDARS))).stdout).toBe(
      [
        "ID     ACCOUNT  NAME      DEFAULT  SOURCE  WRITABLE",
        "cal-1  acc-1    Calendar  yes      yes     yes",
        "",
      ].join("\n"),
    );
    expect((await cli(["rules"], answering(RULES))).stdout).toBe(
      [
        "ID      SOURCE            TARGET        ENABLED  DETAIL  DAYS AHEAD",
        "rule-1  Calendar (acc-1)  Busy (acc-2)  yes      busy    -",
        "",
      ].join("\n"),
    );
    expect((await cli(["status"], answering(STATUS))).stdout).toBe(
      [
        "RULE    STATE   ENABLED  LAST RUN                  CHANGES   BLOCKS  CODE",
        "rule-1  ok      yes      2026-12-08T07:00:00.000Z  +2 ~1 -0  ~43     -",
        "rule-2  paused  no       -                         -         -       -",
        "",
      ].join("\n"),
    );
  });

  it("prints events in the answer's zone, without control characters of a title", async () => {
    const ran = await cli(["events"], answering(EVENTS));
    expect(ran.stdout).toBe(
      [
        "Events from 2026-05-04T00:00:00+02:00 to 2026-05-05T00:00:00+02:00 (Europe/Vienna)",
        "START             END               ACCOUNT          CALENDAR  TITLE       SHOW AS  NOTES",
        "2026-05-04        2026-05-05        me@work.example  Calendar  -           free",
        "2026-05-04 09:00  2026-05-04 10:30  me@work.example  Calendar  Review [2J  busy     private, recurring",
        "",
      ].join("\n"),
    );
    expect(ran.stdout).not.toContain("\u001b");
    expect(ran.stderr).toBe(
      'Not read: calendar "Home" of account acc-2: throttled, retry in 30 s.\n',
    );
  });

  it("prints busy times as a table, with the calendars not read on stderr", async () => {
    const ran = await cli(["freebusy"], answering(FREE_BUSY));
    expect(ran).toEqual({
      code: 0,
      stdout: [
        "Busy from 2026-05-04T00:00:00+02:00 to 2026-05-05T00:00:00+02:00 (Europe/Vienna)",
        "START             END",
        "2026-05-04 09:00  2026-05-04 10:30",
        "2026-05-04 13:00  2026-05-04 14:00",
        "",
      ].join("\n"),
      stderr:
        'Not read: calendar "Home" of account acc-2: reconnect.\nOnly the first calendars were read.\n',
    });
  });

  it("prints free stretches as a table and names a truncated answer on stderr", async () => {
    const ran = await cli(["free-time", "--duration", "60"], answering(FREE_TIME));
    expect(ran).toEqual({
      code: 0,
      stdout: [
        "Free time of at least 60 minutes from 2026-05-04T00:00:00+02:00 to 2026-05-05T00:00:00+02:00 (Europe/Vienna)",
        "START             END",
        "2026-05-04 10:30  2026-05-04 13:00",
        "2026-05-04 14:00  2026-05-04 17:00",
        "",
      ].join("\n"),
      stderr: "The answer lists the first times only; more exist.\n",
    });
  });

  it("says so when no time is busy or free", async () => {
    const none = { errors: [], truncated: false, calendarsTruncated: false };
    const busy = JSON.stringify({ ...JSON.parse(FREE_BUSY), ...none, busy: [] });
    const free = JSON.stringify({ ...JSON.parse(FREE_TIME), ...none, free: [] });
    expect((await cli(["freebusy"], answering(busy))).stdout).toContain("\nNo busy time.\n");
    expect((await cli(["free-time", "--duration", "60"], answering(free))).stdout).toContain(
      "\nNo free time.\n",
    );
  });

  it("removes control, bidi and zero-width characters from every line", async () => {
    const answer = JSON.parse(EVENTS) as { timeZone: string; events: { title: string | null }[] };
    answer.timeZone = "Europe/Vienna\u001b[2J";
    const event = answer.events[1];
    if (event) {
      event.title =
        "A\u202eB\u2066C\u200bD\ufeffE\u2028F" +
        "\u061c\u00ad\u180e\u115f\u1160\u3164\ufff9\u{e0041}\u{e007f}" +
        "\u206a\u034f\u17b4\u{e0100}";
    }
    const ran = await cli(["events"], answering(JSON.stringify(answer)));
    expect(ran.stdout.split("\n")[0]).toBe(
      "Events from 2026-05-04T00:00:00+02:00 to 2026-05-05T00:00:00+02:00 (Europe/Vienna [2J)",
    );
    expect(ran.stdout).toContain("  ABCDE F  ");
    for (const hidden of [
      "\u001b",
      "\u202e",
      "\u2066",
      "\u200b",
      "\ufeff",
      "\u2028",
      "\u061c",
      "\u00ad",
      "\u180e",
      "\u115f",
      "\u1160",
      "\u3164",
      "\ufff9",
      "\u{e0041}",
      "\u{e007f}",
      "\u206a",
      "\u034f",
      "\u17b4",
      "\u{e0100}",
    ]) {
      expect(ran.stdout).not.toContain(hidden);
    }
  });

  it("keeps accents, joiners and variation selectors, which carry meaning", async () => {
    // A family of four (joined with U+200D), a red heart (U+FE0F), and a Persian word with U+200C.
    const kept =
      "\u00e9t\u00e9 M\u00fcller \u{1f468}\u200d\u{1f469}\u200d\u{1f467}\u200d\u{1f466} \u2764\ufe0f \u0645\u06cc\u200c\u0631\u0648\u0645";
    expect(plain(kept)).toBe(kept);
    const answer = JSON.parse(EVENTS) as { events: { title: string | null }[] };
    const event = answer.events[1];
    if (event) event.title = kept;
    const ran = await cli(["events"], answering(JSON.stringify(answer)));
    expect(ran.stdout).toContain(kept);
  });

  it("says so when a list is empty", async () => {
    const ran = await cli(["rules"], answering('{"rules":[],"truncated":false}'));
    expect(ran.stdout).toBe("No rules.\n");
  });
});

describe("--json", () => {
  it("prints the body of the REST answer unchanged", async () => {
    for (const [command, body] of [
      ["accounts", ACCOUNTS],
      ["calendars", CALENDARS],
      ["rules", RULES],
      ["status", STATUS],
      ["events", EVENTS],
      ["freebusy", FREE_BUSY],
      ["free-time", FREE_TIME],
      // Spacing and key order as sent: the CLI does not parse and print again.
      ["accounts", '{ "truncated": false,\n  "accounts": [] }\n'],
    ] as const) {
      const ran = await cli([command, "--json"], answering(body));
      expect(ran).toEqual({
        code: 0,
        stdout: body.endsWith("\n") ? body : `${body}\n`,
        stderr: "",
      });
    }
  });

  it("prints a problem of the API unchanged on stdout and exits with its code", async () => {
    const problem = problemAnswer("forbidden", 403, "This token may not read events.");
    const body = await problem.clone().text();
    const ran = await cli(["events", "--json"], fakeFetch(() => problem).fetch);
    expect(ran).toEqual({
      code: PROBLEM_EXIT.forbidden,
      stdout: `${body}\n`,
      stderr: "slotmirror: This token may not read events.\n",
    });
  });

  it("prints a problem with a code that this version does not know, with exit 12", async () => {
    for (const code of ["future_code", "constructor"]) {
      const problem = problemAnswer(code, 409, "Something new.");
      const body = await problem.clone().text();
      const ran = await cli(["status", "--json"], fakeFetch(() => problem).fetch);
      expect(ran).toEqual({
        code: EXIT.unknownProblem,
        stdout: `${body}\n`,
        stderr: "slotmirror: Something new.\n",
      });
    }
    expect(EXIT.unknownProblem).toBe(12);
  });
});

describe("events options", () => {
  it("passes the options as the query parameters of /events", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(EVENTS));
    const ran = await cli(
      [
        "events",
        "--from",
        "2026-05-04",
        "--to=2026-05-09",
        "--calendar",
        "Work",
        "--calendar",
        "Home",
        "--account",
        "me@example.com",
        "--time-zone",
        "Europe/Vienna",
        "--query",
        "standup",
        "--include-mirrors",
      ],
      fetch,
    );
    expect(ran.code).toBe(0);
    const query = new URL(requests[0]?.url ?? "").searchParams;
    expect([...query]).toEqual([
      ["start", "2026-05-04"],
      ["end", "2026-05-09"],
      ["timeZone", "Europe/Vienna"],
      ["accounts", "me@example.com"],
      ["calendars", "Work"],
      ["calendars", "Home"],
      ["query", "standup"],
      ["includeMirrors", "true"],
    ]);
  });

  it("sends no parameter that was not given", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(EVENTS));
    await cli(["events"], fetch);
    expect(requests[0]?.url).toBe("https://sync.example.com/api/v1/events");
  });
});

describe("free/busy refusals", () => {
  it("names the possible causes of a 403 for free and busy times", async () => {
    const problem = problemAnswer("forbidden", 403, "This credential may not read this resource.");
    for (const command of [["freebusy"], ["free-time", "--duration", "30"]]) {
      const ran = await cli(command, fakeFetch(() => problem.clone()).fetch);
      expect(ran).toEqual({
        code: PROBLEM_EXIT.forbidden,
        stdout: "",
        stderr:
          "slotmirror: This credential may not read this resource. " +
          "The token may lack the free/busy grant, or an admin turned the API off for members.\n",
      });
    }
  });

  it("names a possible cause of a 404 for free and busy times", async () => {
    const problem = problemAnswer("not_found", 404, "No such resource.");
    for (const command of [["freebusy"], ["free-time", "--duration", "30"]]) {
      const ran = await cli(command, fakeFetch(() => problem.clone()).fetch);
      expect(ran).toEqual({
        code: PROBLEM_EXIT.not_found,
        stdout: "",
        stderr:
          "slotmirror: No such resource. " + "Free and busy times may be off on this deployment.\n",
      });
    }
  });

  it("adds no free/busy text to the refusal of another command", async () => {
    const problem = problemAnswer("not_found", 404, "No such resource.");
    const ran = await cli(["events"], fakeFetch(() => problem).fetch);
    expect(ran.stderr).toBe("slotmirror: No such resource.\n");
  });

  it("adds no free/busy text to a 401 or a 429", async () => {
    for (const [code, status] of [
      ["unauthorized", 401],
      ["limit", 429],
    ] as const) {
      const problem = problemAnswer(code, status, "Refused.");
      for (const command of [["freebusy"], ["free-time", "--duration", "30"]]) {
        const ran = await cli(command, fakeFetch(() => problem.clone()).fetch);
        expect(ran.stderr).not.toMatch(/free\/busy|Free and busy/);
      }
    }
  });
});

describe("free/busy options", () => {
  it("passes the options of freebusy as the query parameters of /freebusy", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(FREE_BUSY));
    const ran = await cli(
      [
        "freebusy",
        "--from",
        "2026-05-04",
        "--to=2026-05-09",
        "--calendar",
        "Work",
        "--calendar",
        "Home",
        "--account",
        "me@example.com",
        "--time-zone",
        "Europe/Vienna",
      ],
      fetch,
    );
    expect(ran.code).toBe(0);
    const query = new URL(requests[0]?.url ?? "").searchParams;
    expect(new URL(requests[0]?.url ?? "").pathname).toBe("/api/v1/freebusy");
    expect([...query]).toEqual([
      ["start", "2026-05-04"],
      ["end", "2026-05-09"],
      ["timeZone", "Europe/Vienna"],
      ["accounts", "me@example.com"],
      ["calendars", "Work"],
      ["calendars", "Home"],
    ]);
  });

  it("passes the options of free-time as the query parameters of /free-time", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(FREE_TIME));
    const ran = await cli(
      [
        "free-time",
        "--duration",
        "45",
        "--from",
        "2026-05-04",
        "--to",
        "2026-05-09",
        "--time-zone",
        "Europe/Vienna",
        "--account",
        "acc-1",
        "--calendar",
        "Work",
        "--work-start",
        "09:00",
        "--work-end",
        "17:00",
        "--work-day",
        "mon",
        "--work-day",
        "tue",
      ],
      fetch,
    );
    expect(ran.code).toBe(0);
    expect(new URL(requests[0]?.url ?? "").pathname).toBe("/api/v1/free-time");
    expect([...new URL(requests[0]?.url ?? "").searchParams]).toEqual([
      ["start", "2026-05-04"],
      ["end", "2026-05-09"],
      ["timeZone", "Europe/Vienna"],
      ["accounts", "acc-1"],
      ["calendars", "Work"],
      ["durationMinutes", "45"],
      ["workStart", "09:00"],
      ["workEnd", "17:00"],
      ["workDays", "mon"],
      ["workDays", "tue"],
    ]);
  });

  it("sends no parameter of freebusy that was not given", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(FREE_BUSY));
    await cli(["freebusy"], fetch);
    expect(requests[0]?.url).toBe("https://sync.example.com/api/v1/freebusy");
  });

  it("sends --duration as typed and none when it is missing, for the API to check", async () => {
    const problem = problemAnswer("invalid_arguments", 400, "durationMinutes must be 5 to 480.");
    const { fetch, requests } = fakeFetch(() => problem.clone());
    for (const argv of [
      ["free-time"],
      ["free-time", "--duration", "1e2"],
      ["free-time", "--duration="],
    ]) {
      const ran = await cli(argv, fetch);
      expect(ran.code).toBe(PROBLEM_EXIT.invalid_arguments);
      expect(ran.stderr).toBe("slotmirror: durationMinutes must be 5 to 480.\n");
    }
    expect(
      requests.map((request) => new URL(request.url).searchParams.get("durationMinutes")),
    ).toEqual([null, "1e2", ""]);
  });
});

describe("exit codes", () => {
  it("gives each code of the error catalog its own exit code", async () => {
    const seen = new Set<number>();
    for (const code of ERROR_CODES) {
      const ran = await cli(
        ["status"],
        fakeFetch(() => problemAnswer(code, 400, "Refused.")).fetch,
      );
      expect(ran.code).toBe(PROBLEM_EXIT[code]);
      seen.add(ran.code);
    }
    expect(seen.size).toBe(ERROR_CODES.length);
    for (const reserved of Object.values(EXIT)) expect(seen.has(reserved)).toBe(false);
  });

  it("names the wait of a daily limit and the variable of a refused token", async () => {
    const limit = await cli(
      ["status"],
      fakeFetch(() => problemAnswer("limit", 429, "Daily limit reached.", { "retry-after": "60" }))
        .fetch,
    );
    expect(limit.stderr).toBe("slotmirror: Daily limit reached. Try again in 60 s.\n");
    const refused = await cli(
      ["status"],
      fakeFetch(() => problemAnswer("unauthorized", 401, "Invalid token.")).fetch,
    );
    expect(refused.stderr).toBe("slotmirror: Invalid token. Check SLOTMIRROR_TOKEN.\n");
  });

  it("exits 11 without an answer and 1 for an answer that is not the API's", async () => {
    const network = await cli(
      ["accounts"],
      fakeFetch(() => {
        throw new TypeError("fetch failed");
      }).fetch,
    );
    expect(network.code).toBe(EXIT.network);
    expect(network.stderr).toBe(
      "slotmirror: no answer from https://sync.example.com: fetch failed\n",
    );
    const html = new Response("<html></html>", {
      status: 404,
      headers: { "content-type": "text/html" },
    });
    const unexpected = await cli(["accounts", "--json"], fakeFetch(() => html).fetch);
    expect(unexpected.code).toBe(EXIT.unexpected);
    expect(unexpected.stdout).toBe("");
    expect(unexpected.stderr).toMatch(
      /did not answer as the slotmirror REST API \(HTTP 404, text\/html\)/,
    );
  });

  it("names the address of a redirect and exits 1", async () => {
    const moved = new Response(null, {
      status: 308,
      headers: { location: "https://new.example.com/api/v1/status" },
    });
    const ran = await cli(["status"], fakeFetch(() => moved).fetch);
    expect(ran).toEqual({
      code: EXIT.unexpected,
      stdout: "",
      stderr:
        "slotmirror: https://sync.example.com redirected to https://new.example.com/api/v1/status. " +
        "Set SLOTMIRROR_URL to the address that answers.\n",
    });
  });

  it("refuses a wrong command line with exit 2 and calls nothing", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(ACCOUNTS));
    for (const argv of [
      [],
      ["unknown"],
      ["accounts", "--from", "2026-05-04"],
      ["accounts", "extra"],
      ["events", "--from"],
      ["events", "--from", "a", "--from", "b"],
      ["events", "--json=yes"],
    ]) {
      const ran = await cli(argv, fetch);
      expect(ran.code, argv.join(" ")).toBe(EXIT.usage);
      expect(ran.stdout).toBe("");
      expect(ran.stderr).not.toBe("");
    }
    expect(requests).toHaveLength(0);
  });

  it("exits 2 without an address and 4 without a token, before any call", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(ACCOUNTS));
    const noUrl = await cli(["accounts"], fetch, { SLOTMIRROR_TOKEN: TOKEN });
    expect(noUrl).toMatchObject({
      code: EXIT.usage,
      stderr: expect.stringMatching(/SLOTMIRROR_URL/),
    });
    const noToken = await cli(["accounts"], fetch, {
      SLOTMIRROR_URL: URL_OK,
      SLOTMIRROR_TOKEN: " ",
    });
    expect(noToken).toMatchObject({
      code: PROBLEM_EXIT.unauthorized,
      stderr: expect.stringMatching(/SLOTMIRROR_TOKEN/),
    });
    const plainHttp = await cli(["accounts"], fetch, {
      SLOTMIRROR_URL: "http://sync.example.com",
      SLOTMIRROR_TOKEN: TOKEN,
    });
    expect(plainHttp).toMatchObject({ code: EXIT.usage, stderr: expect.stringMatching(/https/) });
    expect(requests).toHaveLength(0);
  });

  it("refuses a token with a line break with exit 4, without printing it or calling", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(ACCOUNTS));
    const ran = await cli(["accounts"], fetch, {
      SLOTMIRROR_URL: URL_OK,
      SLOTMIRROR_TOKEN: `${TOKEN}\nX-Other: 1`,
    });
    expect(ran).toEqual({
      code: PROBLEM_EXIT.unauthorized,
      stdout: "",
      stderr: expect.stringMatching(/^slotmirror: SLOTMIRROR_TOKEN holds a character/),
    });
    expect(requests).toHaveLength(0);
  });

  it("prints help and the version with exit 0 and without credentials", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(ACCOUNTS));
    const help = await cli(["--help"], fetch, {});
    expect(help.code).toBe(0);
    expect(help.stdout).toMatch(/^Usage: slotmirror <command>/);
    for (const command of [
      "accounts",
      "calendars",
      "rules",
      "status",
      "events",
      "freebusy",
      "free-time",
    ]) {
      expect(help.stdout).toContain(`  ${command} `);
    }
    const events = await cli(["events", "-h"], fetch, {});
    expect(events.stdout).toContain("--calendar CALENDAR");
    // The API matches a calendar by its name or its ID.
    expect(events.stdout).toContain("Only calendars with this name or ID. Repeat for more");
    const freeTime = await cli(["free-time", "-h"], fetch, {});
    expect(freeTime.stdout).toContain("--duration MINUTES");
    expect(freeTime.stdout).toContain("--work-day DAY");
    expect((await cli(["--version"], fetch, {})).stdout).toMatch(/^\d+\.\d+\.\d+\n$/);
    expect(requests).toHaveLength(0);
  });
});
