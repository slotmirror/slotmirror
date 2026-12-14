import { describe, expect, it } from "vitest";
import type { Fetch } from "../src/client/index.ts";
import { environmentCredentials } from "../src/credentials.ts";
import { EXIT, PROBLEM_EXIT } from "../src/exit-codes.ts";
import { run } from "../src/run.ts";
import { fakeFetch, jsonAnswer, problemAnswer, TOKEN } from "./fake-fetch.ts";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

interface Ran {
  code: number;
  stdout: string;
  stderr: string;
}

let currentStderr = (): string => "";

async function cli(
  argv: string[],
  fetch: Fetch,
  files: Record<string, string> = {},
  stdin?: string,
): Promise<Ran> {
  let stdout = "";
  let stderr = "";
  currentStderr = () => stderr;
  const code = await run(argv, {
    credentials: environmentCredentials({
      SLOTMIRROR_URL: "https://sync.example.com",
      SLOTMIRROR_TOKEN: TOKEN,
    }),
    fetch,
    stdout: (text) => (stdout += text),
    stderr: (text) => (stderr += text),
    readFile: async (path) => {
      const text = files[path];
      if (text === undefined) throw new Error("no such file");
      return text;
    },
    ...(stdin === undefined ? {} : { readStdin: async () => stdin }),
  });
  expect(stdout + stderr).not.toContain(TOKEN);
  return { code, stdout, stderr };
}

async function sent(request: Request | undefined) {
  const text = (await request?.text()) ?? "";
  return {
    method: request?.method,
    path: new URL(request?.url ?? "https://x.example").pathname,
    search: new URL(request?.url ?? "https://x.example").search,
    body: text === "" ? undefined : (JSON.parse(text) as Record<string, unknown>),
  };
}

const SYNC = '{"requested":["acc-2"],"failed":[],"truncated":false}';
const PAUSE = '{"ruleId":"r1","enabled":false,"changed":true,"copies":"removal_queued"}';
const RESUME = '{"ruleId":"r1","enabled":true,"changed":true,"syncRequested":true}';
const CREATED = '{"eventId":"ev-1","calendarId":"cal-1","replayed":false}';
const UPDATED = '{"eventId":"ev-1","replayed":false}';
const DELETED = '{"eventId":"ev-1","deleted":true,"replayed":false}';

describe("sync control", () => {
  it("asks for a sync of all rules with an empty body", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(SYNC));
    const ran = await cli(["sync"], fetch);
    expect(await sent(requests[0])).toEqual({
      method: "POST",
      path: "/api/v1/sync",
      search: "",
      body: {},
    });
    expect(ran).toEqual({
      code: 0,
      stdout: "Sync requested for 1 account: acc-2\n",
      stderr: "",
    });
  });

  it("asks for the sync of one rule", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(SYNC));
    await cli(["sync", "--rule", "r1"], fetch);
    expect((await sent(requests[0])).body).toEqual({ ruleId: "r1" });
  });

  it("pauses a rule, with the copies removed unless --keep-copies", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(PAUSE));
    const plain = await cli(["rules", "pause", "r1"], fetch);
    await cli(["rules", "pause", "r1", "--keep-copies"], fetch);
    expect(await sent(requests[0])).toEqual({
      method: "POST",
      path: "/api/v1/rules/r1/pause",
      search: "",
      body: {},
    });
    expect((await sent(requests[1])).body).toEqual({ keepCopies: true });
    expect(plain.stdout).toBe("Rule r1 paused.\nIts blocks are removed in the background.\n");
  });

  it("resumes a rule without a body", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(RESUME));
    const ran = await cli(["rules", "resume", "r1"], fetch);
    expect(await sent(requests[0])).toEqual({
      method: "POST",
      path: "/api/v1/rules/r1/resume",
      search: "",
      body: undefined,
    });
    expect(ran.stdout).toBe("Rule r1 resumed.\nA sync is requested.\n");
  });

  it("keeps the read command rules apart from rules pause and rules resume", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer('{"rules":[],"truncated":false}'));
    const ran = await cli(["rules"], fetch);
    expect(ran.stdout).toBe("No rules.\n");
    expect((await sent(requests[0])).method).toBe("GET");
  });
});

describe("event writes", () => {
  it("creates an event with every field, and prints the generated request ID first", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(CREATED));
    const ran = await cli(
      [
        "events",
        "create",
        "--calendar",
        "cal-1",
        "--title",
        "Focus",
        "--start",
        "2026-12-15T09:00:00+01:00",
        "--end",
        "2026-12-15T10:00:00+01:00",
        "--time-zone",
        "Europe/Vienna",
        "--location",
        "Office",
        "--body",
        "Notes",
        "--show-as",
        "tentative",
        "--private",
      ],
      fetch,
    );
    const request = await sent(requests[0]);
    expect(request).toMatchObject({ method: "POST", path: "/api/v1/events", search: "" });
    expect(request.body).toEqual({
      calendarId: "cal-1",
      title: "Focus",
      start: "2026-12-15T09:00:00+01:00",
      end: "2026-12-15T10:00:00+01:00",
      timeZone: "Europe/Vienna",
      location: "Office",
      body: "Notes",
      showAs: "tentative",
      private: true,
      requestId: expect.stringMatching(UUID),
    });
    const requestId = String(request.body?.["requestId"]);
    expect(ran.stderr).toBe(
      `slotmirror: request ID ${requestId}. To retry this call, pass --request-id ${requestId}.\n`,
    );
    expect(ran.stdout).toBe("Event ev-1 created in calendar cal-1.\n");
    expect(requests[0]?.headers.get("content-type")).toBe("application/json");
  });

  it("creates an all-day event from two dates and sends only the fields given", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(CREATED));
    await cli(
      [
        "events",
        "create",
        "--calendar",
        "cal-1",
        "--title",
        "Holiday",
        "--start",
        "2026-12-24",
        "--end",
        "2026-12-25",
        "--request-id",
        "retry-0001",
      ],
      fetch,
    );
    expect((await sent(requests[0])).body).toEqual({
      calendarId: "cal-1",
      title: "Holiday",
      start: "2026-12-24",
      end: "2026-12-25",
      requestId: "retry-0001",
    });
  });

  it("uses a given request ID unchanged and prints no notice, so that a retry repeats the call", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(CREATED));
    const argv = [
      "events",
      "create",
      "--calendar",
      "c",
      "--title",
      "t",
      "--start",
      "2026-12-24",
      "--end",
      "2026-12-25",
      "--request-id",
      "my-key-1234",
    ];
    const first = await cli(argv, fetch);
    const second = await cli(argv, fetch);
    expect(first.stderr).toBe("");
    expect(second.stderr).toBe("");
    const [one, two] = [await sent(requests[0]), await sent(requests[1])];
    expect(one.body).toEqual(two.body);
    expect(two.body?.["requestId"]).toBe("my-key-1234");
  });

  it("generates a new request ID for each call without one", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(CREATED));
    const argv = [
      "events",
      "create",
      "--calendar",
      "c",
      "--title",
      "t",
      "--start",
      "2026-12-24",
      "--end",
      "2026-12-25",
    ];
    await cli(argv, fetch);
    await cli(argv, fetch);
    const ids = [
      (await sent(requests[0])).body?.["requestId"],
      (await sent(requests[1])).body?.["requestId"],
    ];
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("prints the request ID also when the call fails, so that a retry can reuse it", async () => {
    // The ID must already be on stderr when the call starts, not printed after it fails.
    let stderrAtCall: string | undefined;
    const { fetch } = fakeFetch(() => {
      stderrAtCall = currentStderr();
      throw new TypeError("fetch failed");
    });
    const ran = await cli(["events", "delete", "ev-1"], fetch);
    expect(ran.code).toBe(EXIT.network);
    expect(stderrAtCall).toMatch(/^slotmirror: request ID [0-9a-f-]{36}\./);
    expect(ran.stderr).toMatch(
      /^slotmirror: request ID [0-9a-f-]{36}\. To retry this call, pass --request-id /,
    );
  });

  it("reads the description from a file or from standard input, without the last line break", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(CREATED));
    const base = [
      "events",
      "create",
      "--calendar",
      "c",
      "--title",
      "t",
      "--start",
      "2026-12-24",
      "--end",
      "2026-12-25",
      "--request-id",
      "key-12345",
    ];
    await cli([...base, "--body-file", "notes.txt"], fetch, { "notes.txt": "Line 1\nLine 2\n" });
    await cli([...base, "--body-file", "-"], fetch, {}, "From stdin\r\n");
    expect((await sent(requests[0])).body?.["body"]).toBe("Line 1\nLine 2");
    expect((await sent(requests[1])).body?.["body"]).toBe("From stdin");
  });

  it("refuses --body with --body-file, and a file that cannot be read, without a call", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(CREATED));
    const base = [
      "events",
      "create",
      "--calendar",
      "c",
      "--title",
      "t",
      "--start",
      "a",
      "--end",
      "b",
    ];
    const both = await cli([...base, "--body", "x", "--body-file", "f"], fetch);
    const missing = await cli([...base, "--body-file", "nope.txt"], fetch);
    const noStdin = await cli([...base, "--body-file", "-"], fetch);
    expect(both).toMatchObject({ code: EXIT.usage, stderr: expect.stringContaining("not both") });
    expect(missing).toMatchObject({
      code: EXIT.usage,
      stderr: expect.stringContaining("Cannot read nope.txt: no such file"),
    });
    expect(noStdin.code).toBe(EXIT.usage);
    expect(requests).toHaveLength(0);
  });

  it("changes only the fields given, with --no-private as false", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(UPDATED));
    const ran = await cli(
      ["events", "update", "AAMk/x", "--title", "New", "--no-private", "--request-id", "key-12345"],
      fetch,
    );
    expect(await sent(requests[0])).toEqual({
      method: "PATCH",
      path: "/api/v1/events/AAMk%2Fx",
      search: "",
      body: { title: "New", private: false, requestId: "key-12345" },
    });
    expect(ran.stdout).toBe("Event ev-1 changed.\n");
  });

  it("deletes an event at once, with a request ID and no question", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(DELETED));
    const ran = await cli(["events", "delete", "ev-1", "--request-id", "key-12345"], fetch);
    expect(await sent(requests[0])).toEqual({
      method: "DELETE",
      path: "/api/v1/events/ev-1",
      search: "",
      body: { requestId: "key-12345" },
    });
    expect(ran).toEqual({ code: 0, stdout: "Event ev-1 deleted.\n", stderr: "" });
  });

  it("says that a replayed answer wrote nothing new", async () => {
    const { fetch } = fakeFetch(() =>
      jsonAnswer('{"eventId":"ev-1","deleted":true,"replayed":true}'),
    );
    const ran = await cli(["events", "delete", "ev-1", "--request-id", "key-12345"], fetch);
    expect(ran.stdout).toBe("Event ev-1 was deleted by the first call with this request ID.\n");
  });

  it("keeps the read command events apart from the event writes", async () => {
    const { fetch, requests } = fakeFetch(() =>
      jsonAnswer(
        '{"start":"a","end":"b","timeZone":"UTC","events":[{"accountId":"a","account":"A","calendar":"C","title":"T","location":null,"start":"2026-12-15T09:00:00","end":"2026-12-15T10:00:00","allDay":false,"showAs":"busy","private":false,"declined":false,"recurring":false,"mirror":false,"eventId":"ev-9"}],"errors":[],"truncated":false,"calendarsTruncated":false}',
      ),
    );
    const ran = await cli(["events"], fetch);
    expect((await sent(requests[0])).method).toBe("GET");
    expect(ran.stdout).toContain("EVENT ID");
    expect(ran.stdout).toContain("ev-9");
  });
});

describe("--json", () => {
  it("prints the answer of every write as the server sent it", async () => {
    const cases: [string[], string][] = [
      [["sync"], '{"requested":[],  "failed":[],"truncated":false}'],
      [["rules", "pause", "r1"], PAUSE],
      [["rules", "resume", "r1"], RESUME],
      [
        [
          "events",
          "create",
          "--calendar",
          "c",
          "--title",
          "t",
          "--start",
          "a",
          "--end",
          "b",
          "--request-id",
          "key-12345",
        ],
        CREATED,
      ],
      [["events", "update", "ev-1", "--title", "x"], UPDATED],
      [["events", "delete", "ev-1", "--request-id", "key-12345"], DELETED],
    ];
    for (const [argv, body] of cases) {
      const ran = await cli([...argv, "--json"], fakeFetch(() => jsonAnswer(body)).fetch);
      expect(ran, argv.join(" ")).toMatchObject({ code: 0, stdout: `${body}\n` });
    }
  });

  it("prints the request ID on stderr and the answer alone on stdout", async () => {
    const ran = await cli(
      ["events", "delete", "ev-1", "--json"],
      fakeFetch(() => jsonAnswer(DELETED)).fetch,
    );
    expect(ran.stdout).toBe(`${DELETED}\n`);
    expect(ran.stderr).toMatch(/request ID/);
  });

  it("prints a problem body unchanged", async () => {
    const problem = problemAnswer("conflict", 409, "The event has attendees.");
    const text = await problem.clone().text();
    const ran = await cli(["events", "delete", "ev-1", "--json"], fakeFetch(() => problem).fetch);
    expect(ran.code).toBe(PROBLEM_EXIT.conflict);
    expect(ran.stdout).toBe(`${text}\n`);
  });
});

describe("a deployment that does not offer the writes", () => {
  it("names the missing flag for a 405 on events create", async () => {
    const answer = problemAnswer("method_not_allowed", 405, "Only GET is allowed here.", {
      allow: "GET, HEAD",
    });
    const ran = await cli(
      [
        "events",
        "create",
        "--calendar",
        "c",
        "--title",
        "t",
        "--start",
        "a",
        "--end",
        "b",
        "--request-id",
        "key-12345",
      ],
      fakeFetch(() => answer).fetch,
    );
    expect(ran).toEqual({
      code: PROBLEM_EXIT.method_not_allowed,
      stdout: "",
      stderr:
        "slotmirror: Only GET is allowed here. This deployment does not offer event writes: " +
        "its operator has not set MCP_EVENTS_WRITE_ENABLED=1.\n",
    });
  });

  it("names the possible flag for a 404 on each event write and sync command", async () => {
    const events = [
      ["events", "update", "ev-1", "--title", "x", "--request-id", "key-12345"],
      ["events", "delete", "ev-1", "--request-id", "key-12345"],
    ];
    for (const argv of events) {
      const ran = await cli(
        argv,
        fakeFetch(() => problemAnswer("not_found", 404, "No such resource.")).fetch,
      );
      expect(ran.code).toBe(PROBLEM_EXIT.not_found);
      expect(ran.stderr).toContain("MCP_EVENTS_WRITE_ENABLED=1");
      expect(ran.stderr).toContain("or the calendar or event is not yours");
    }
    for (const argv of [["sync"], ["rules", "pause", "r1"], ["rules", "resume", "r1"]]) {
      const ran = await cli(
        argv,
        fakeFetch(() => problemAnswer("not_found", 404, "No such resource.")).fetch,
      );
      expect(ran.code).toBe(PROBLEM_EXIT.not_found);
      expect(ran.stderr).toContain("MCP_SYNC_WRITE_ENABLED=1");
    }
    const sync405 = await cli(
      ["sync"],
      fakeFetch(() => problemAnswer("method_not_allowed", 405, "Only GET is allowed here.")).fetch,
    );
    expect(sync405.stderr).toContain("does not offer sync control");
  });

  it("names the calendar grant for a 403 and the reason of a conflict", async () => {
    const forbidden = await cli(
      ["events", "delete", "ev-1", "--request-id", "key-12345"],
      fakeFetch(() =>
        problemAnswer("forbidden", 403, "This credential may not change this resource."),
      ).fetch,
    );
    expect(forbidden.stderr).toContain("not open for event writes (Calendars page)");
    const body = JSON.stringify({
      type: "about:blank",
      title: "Conflict",
      status: 409,
      code: "conflict",
      detail: "The event may not change.",
      reason: "has_attendees",
    });
    const conflict = await cli(
      ["events", "delete", "ev-1", "--request-id", "key-12345"],
      fakeFetch(
        () =>
          new Response(body, {
            status: 409,
            headers: { "content-type": "application/problem+json" },
          }),
      ).fetch,
    );
    expect(conflict).toEqual({
      code: PROBLEM_EXIT.conflict,
      stdout: "",
      stderr: "slotmirror: The event may not change. (has_attendees)\n",
    });
  });
});

describe("a wrong command line for a write", () => {
  it("exits 2 and calls nothing", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(CREATED));
    const full = ["--calendar", "c", "--title", "t", "--start", "a", "--end", "b"];
    const cases: [string[], RegExp][] = [
      [["events", "create"], /Missing --calendar, --title, --start, --end\./],
      [["events", "create", ...full.slice(0, 6)], /Missing --end\./],
      [["events", "create", ...full, "extra"], /Unexpected argument "extra"/],
      [["events", "update"], /Missing argument <event-id>/],
      [["events", "update", "ev-1"], /Nothing to change/],
      [["events", "update", "ev-1", "--private", "--no-private"], /not both/],
      [["events", "update", "a", "b", "--title", "x"], /Unexpected argument "b"/],
      [["events", "delete"], /Missing argument <event-id>/],
      [["events", "delete", "ev-1", "--yes"], /Unknown option --yes/],
      [["rules", "pause"], /Missing argument <rule-id>/],
      [["rules", "resume", "r1", "r2"], /Unexpected argument "r2"/],
      [["rules", "pause", "r1", "--keep-copies=yes"], /takes no value/],
      [["sync", "r1"], /Unexpected argument "r1"/],
      [["sync", "--rule"], /needs a value/],
    ];
    for (const [argv, message] of cases) {
      const ran = await cli(argv, fetch);
      expect(ran.code, argv.join(" ")).toBe(EXIT.usage);
      expect(ran.stderr, argv.join(" ")).toMatch(message);
      expect(ran.stdout).toBe("");
    }
    expect(requests).toHaveLength(0);
  });

  it("passes a value that the API alone judges, such as a wrong show-as, on to the API", async () => {
    const { fetch } = fakeFetch(() =>
      problemAnswer("invalid_arguments", 400, "showAs is not allowed."),
    );
    const ran = await cli(
      [
        "events",
        "create",
        "--calendar",
        "c",
        "--title",
        "t",
        "--start",
        "a",
        "--end",
        "b",
        "--show-as",
        "away",
      ],
      fetch,
    );
    expect(ran).toMatchObject({ code: PROBLEM_EXIT.invalid_arguments });
  });

  it("lists the writes in the help, with their positional arguments", async () => {
    const { fetch, requests } = fakeFetch(() => jsonAnswer(SYNC));
    const help = await cli(["--help"], fetch);
    for (const name of [
      "sync",
      "rules pause",
      "rules resume",
      "events create",
      "events update",
      "events delete",
    ]) {
      expect(help.stdout).toContain(`  ${name} `);
    }
    const update = await cli(["events", "update", "--help"], fetch);
    expect(update.code).toBe(0);
    expect(update.stdout).toMatch(
      /^Usage: slotmirror events update <event-id> \[options\] \[--json\]/,
    );
    expect(update.stdout).toContain("--no-private");
    expect(update.stdout).toContain("--request-id ID");
    expect(requests).toHaveLength(0);
  });
});
