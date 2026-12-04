/**
 * A rule can copy the titles of events that the source marks private (`copyPrivateTitles`). Only
 * the title passes; location and description stay out, and the copy stays private in the target.
 * These tests pin that chain from the provider event to the provider body, the rewrite of existing
 * copies after a change of the option, and the switch in the mirroring panel.
 */
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountSync } from "../src/account-sync";
import { ruleOptionsSchema, type RuleOptions } from "../src/config";
import { loadEditorState, setDirections, setRuleDetails } from "../src/editor";
import { en } from "../src/i18n/en";
import { directionChanges } from "../src/pages/next/mirroring";
import { toGraphBlock } from "../src/providers/graph-calendar";
import { fromGoogleEvent, toGoogleBlock } from "../src/sync/google-events";
import { fromGraphEvent } from "../src/sync/graph-events";
import { desiredBlocks } from "../src/sync/plan";
import type { DesiredBlock, SourceEvent } from "../src/sync/types";
import { BASE, EMPTY_FAKE_SEED, noFakeNetwork, signIn, stopClock } from "./helpers";

const TAG = "tag123456789";
const DAY = 86_400_000;

/** What a copy shows in the target, read from the body that the provider receives. */
interface Written {
  title: string;
  location: string;
  description: string;
  private: boolean;
}

interface Direction {
  name: string;
  /** The source event as the source provider returns it. */
  event: (isPrivate: boolean) => SourceEvent;
  /** The same event, marked confidential in the source. */
  confidential: () => SourceEvent;
  /** The body of the copy as the target provider receives it. */
  write: (block: DesiredBlock) => Written;
}

function googleEvent(visibility: string): SourceEvent {
  return fromGoogleEvent({
    id: "todo-1",
    status: "confirmed",
    summary: "Dentist",
    location: "Main Street 1",
    description: "Bring the card",
    visibility,
    start: { dateTime: "2026-11-02T09:00:00Z" },
    end: { dateTime: "2026-11-02T10:00:00Z" },
  })!;
}

function graphEvent(sensitivity: string): SourceEvent {
  return fromGraphEvent({
    id: "meeting-1",
    type: "singleInstance",
    start: { dateTime: "2026-11-02T09:00:00.0000000", timeZone: "UTC" },
    end: { dateTime: "2026-11-02T10:00:00.0000000", timeZone: "UTC" },
    isAllDay: false,
    showAs: "busy",
    sensitivity,
    subject: "Dentist",
    location: { displayName: "Main Street 1" },
    body: { content: "Bring the card" },
  })!;
}

const DIRECTIONS: Direction[] = [
  {
    name: "from Google to Outlook",
    event: (isPrivate) => googleEvent(isPrivate ? "private" : "default"),
    confidential: () => googleEvent("confidential"),
    write: (block) => {
      const body = toGraphBlock(block, TAG);
      return {
        title: body.subject,
        location: body.location.displayName,
        description: body.body.content,
        private: body.sensitivity === "private",
      };
    },
  },
  {
    name: "from Outlook to Google",
    event: (isPrivate) => graphEvent(isPrivate ? "private" : "normal"),
    confidential: () => graphEvent("confidential"),
    write: (block) => {
      const body = toGoogleBlock(block, TAG);
      return {
        title: body.summary,
        location: body.location,
        description: body.description,
        private: body.visibility === "private",
      };
    },
  },
];

async function copy(
  direction: Direction,
  isPrivate: boolean,
  options: Partial<RuleOptions>,
): Promise<{ block: DesiredBlock; written: Written }> {
  const event = direction.event(isPrivate);
  expect(event.isPrivate).toBe(isPrivate);
  const [block] = await desiredBlocks("rule", [event], ruleOptionsSchema.parse(options));
  if (!block) throw new Error("the rule wrote no copy");
  return { block, written: direction.write(block) };
}

const TITLE_LEVELS = ["title", "title_location", "full"] as const;

describe.each(DIRECTIONS)("titles of private events $name", (direction) => {
  it.each(TITLE_LEVELS)("withholds the title at %s while the option is off", async (level) => {
    for (const options of [
      { detailLevel: level },
      { detailLevel: level, copyPrivateTitles: false },
    ]) {
      const { written } = await copy(direction, true, options);
      expect(written).toEqual({ title: "Busy", location: "", description: "", private: true });
    }
  });

  it.each(TITLE_LEVELS)("copies only the title at %s while the option is on", async (level) => {
    // Also where the rule shows its copies as they are: the copy of a private event stays private.
    for (const markPrivate of [true, false]) {
      const { written } = await copy(direction, true, {
        detailLevel: level,
        markPrivate,
        copyPrivateTitles: true,
      });
      expect(written).toEqual({ title: "Dentist", location: "", description: "", private: true });
    }
  });

  it("treats a confidential event like a private one, with the option off and on", async () => {
    const event = direction.confidential();
    expect(event.isPrivate).toBe(true);
    for (const [options, title] of [
      [{ detailLevel: "full" }, "Busy"],
      [{ detailLevel: "full", copyPrivateTitles: true }, "Dentist"],
    ] as const) {
      const [block] = await desiredBlocks("rule", [event], ruleOptionsSchema.parse(options));
      if (!block) throw new Error("the rule wrote no copy");
      expect(direction.write(block)).toEqual({
        title,
        location: "",
        description: "",
        private: true,
      });
    }
  });

  it("copies no title at the level busy, also with the option on", async () => {
    const { written } = await copy(direction, true, {
      detailLevel: "busy",
      copyPrivateTitles: true,
    });
    expect(written).toEqual({ title: "Busy", location: "", description: "", private: true });
  });

  it.each(["busy", ...TITLE_LEVELS] as const)(
    "copies an event that is not private the same way at %s, with the option on or off",
    async (level) => {
      for (const markPrivate of [true, false]) {
        const off = await copy(direction, false, { detailLevel: level, markPrivate });
        const on = await copy(direction, false, {
          detailLevel: level,
          markPrivate,
          copyPrivateTitles: true,
        });
        expect(on.written).toEqual(off.written);
        expect(on.block).toEqual(off.block);
      }
    },
  );
});

type Stub = DurableObjectStub<AccountSync>;

describe("a changed option reaches the existing copies", () => {
  const stubs = new Set<Stub>();

  beforeEach(() => {
    stopClock();
    noFakeNetwork();
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await Promise.all(
      [...stubs].map((stub) =>
        runInDurableObject(stub, (_instance, state) => state.storage.deleteAlarm()),
      ),
    );
    stubs.clear();
  });

  function at(days: number, hour: number): string {
    return new Date(
      Math.floor(Date.now() / DAY) * DAY + days * DAY + hour * 3_600_000,
    ).toISOString();
  }

  async function alarms(stub: Stub): Promise<number> {
    let count = 0;
    while (await runDurableObjectAlarm(stub)) count++;
    return count;
  }

  /** Title, privacy, location and description of every copy in the simulated target, by start. */
  function copies(target: Stub) {
    return runInDurableObject(target, (_instance, state) =>
      state.storage.sql
        .exec<{ is_private: number; content: string }>(
          "SELECT is_private, content FROM fake_blocks ORDER BY start",
        )
        .toArray()
        .map((row) => {
          const content = JSON.parse(row.content) as {
            subject: string;
            location: string;
            body: string;
          };
          return {
            title: content.subject,
            location: content.location,
            description: content.body,
            private: row.is_private === 1,
          };
        }),
    );
  }

  /**
   * Two simulated accounts, the mirroring from the first into the second at "title", private, and
   * two events in the source: an open meeting and a private one.
   */
  async function setup(name: string) {
    const { user } = await signIn(`${name}@org.example`);
    const sourceId = `${name}-a`;
    const targetId = `${name}-b`;
    await env.DB.batch(
      [sourceId, targetId].flatMap((id) => [
        env.DB.prepare(
          "INSERT INTO accounts (id, user_id, provider, email) VALUES (?, ?, 'microsoft', ?)",
        ).bind(id, user.id, `${id}@example.com`),
        env.DB.prepare(
          `INSERT INTO calendars (id, account_id, remote_id, name, can_edit, is_default, is_source)
           VALUES (?, ?, 'main', 'Cal', 1, 1, 1)`,
        ).bind(`${id}-main`, id),
      ]),
    );
    const source = env.ACCOUNT_SYNC.getByName(sourceId);
    const target = env.ACCOUNT_SYNC.getByName(targetId);
    stubs.add(source).add(target);
    for (const [id, stub] of [
      [sourceId, source],
      [targetId, target],
    ] as const) {
      await stub.storeTokens(id, {
        refreshToken: "fake",
        accessToken: "fake",
        accessExpiresAt: Date.now() + 365 * DAY,
      });
      await stub.seedFake(EMPTY_FAKE_SEED, 0);
    }
    await source.addFakeEvent({
      id: "standup",
      start: at(2, 9),
      end: at(2, 10),
      subject: "Standup",
    });
    await source.addFakeEvent({
      id: "dentist",
      start: at(3, 9),
      end: at(3, 10),
      subject: "Dentist",
      isPrivate: true,
    });
    await setDirections(env, user, [
      { from: sourceId, to: targetId, choice: "title", markPrivate: true },
    ]);
    await alarms(target);
    return { user, sourceId, targetId, target };
  }

  it("rewrites the copy of a private event when the option goes on, and back when it goes off", async () => {
    const { user, sourceId, targetId, target } = await setup("ptsync");
    const standup = { title: "Standup", location: "", description: "", private: true };
    const hidden = { title: "Busy", location: "", description: "", private: true };
    const shown = { title: "Dentist", location: "", description: "", private: true };
    expect(await copies(target)).toEqual([standup, hidden]);

    // The editor asks the target account to sync; its alarm rewrites the copy in place.
    await setRuleDetails(env, user, {
      copyPrivateTitles: [{ from: sourceId, to: targetId, on: true }],
    });
    expect(await alarms(target)).toBeGreaterThan(0);
    expect(await copies(target)).toEqual([standup, shown]);

    await setRuleDetails(env, user, {
      copyPrivateTitles: [{ from: sourceId, to: targetId, on: false }],
    });
    expect(await alarms(target)).toBeGreaterThan(0);
    expect(await copies(target)).toEqual([standup, hidden]);
  });
});

describe("the org cap and the option for titles of private events", () => {
  beforeEach(() => {
    stopClock();
    noFakeNetwork();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("keeps every title out at a cap of busy, also with the option on", async () => {
    // MAX_DETAIL_FROM_EXTERNAL is "busy" in the test bindings: external source, org target.
    const { user } = await signIn("ptcap@org.example");
    const sourceId = "ptcap-a";
    const targetId = "ptcap-b";
    await env.DB.batch(
      [
        [sourceId, "ptcap-a@example.com"],
        [targetId, "ptcap-b@org.example"],
      ].flatMap(([id, email]) => [
        env.DB.prepare(
          "INSERT INTO accounts (id, user_id, provider, email) VALUES (?, ?, 'microsoft', ?)",
        ).bind(id, user.id, email),
        env.DB.prepare(
          `INSERT INTO calendars (id, account_id, remote_id, name, can_edit, is_default, is_source)
           VALUES (?, ?, 'main', 'Cal', 1, 1, 1)`,
        ).bind(`${id}-main`, id),
      ]),
    );
    const source = env.ACCOUNT_SYNC.getByName(sourceId);
    const target = env.ACCOUNT_SYNC.getByName(targetId);
    try {
      for (const [id, stub] of [
        [sourceId, source],
        [targetId, target],
      ] as const) {
        await stub.storeTokens(id, {
          refreshToken: "fake",
          accessToken: "fake",
          accessExpiresAt: Date.now() + 365 * DAY,
        });
        await stub.seedFake(EMPTY_FAKE_SEED, 0);
      }
      const start = new Date(Math.floor(Date.now() / DAY) * DAY + 3 * DAY + 9 * 3_600_000);
      await source.addFakeEvent({
        id: "dentist",
        start: start.toISOString(),
        end: new Date(start.getTime() + 3_600_000).toISOString(),
        subject: "Dentist",
        isPrivate: true,
      });
      await setDirections(env, user, [
        { from: sourceId, to: targetId, choice: "title", markPrivate: true },
      ]);
      // The editor may store a level that the cap allows; the run applies the cap again. Store
      // the wider level and the option directly, as an older rule or a lowered cap leaves them.
      await env.DB.prepare(
        "UPDATE rules SET options = json_set(options, '$.detailLevel', 'title', '$.copyPrivateTitles', json('true')) WHERE user_id = ?",
      )
        .bind(user.id)
        .run();
      while (await runDurableObjectAlarm(target));
      const rows = await runInDurableObject(target, (_instance, state) =>
        state.storage.sql
          .exec<{ is_private: number; content: string }>(
            "SELECT is_private, content FROM fake_blocks ORDER BY start",
          )
          .toArray(),
      );
      expect(rows).toHaveLength(1);
      expect(JSON.parse(rows[0]!.content)).toMatchObject({
        subject: "Busy",
        location: "",
      });
      expect(rows[0]!.is_private).toBe(1);
    } finally {
      await Promise.all(
        [source, target].map((stub) =>
          runInDurableObject(stub, (_instance, state) => state.storage.deleteAlarm()),
        ),
      );
    }
  });
});

describe("the switch for titles of private events in the mirroring panel", () => {
  beforeEach(() => {
    // Syncing reads the target calendar; it is empty in these tests.
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("calendarView")) return Response.json({ value: [] });
      if (url.includes("googleapis.com/calendar")) return Response.json({ items: [] });
      return new Response("unexpected", { status: 500 });
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** A user with a Google account (the source) and a Microsoft account, one calendar each. */
  async function setup(prefix: string) {
    const { user, cookie } = await signIn(`${prefix}@org.example`);
    const accounts = [
      [`${prefix}-g`, `${prefix}@gmail.com`, "google"],
      [`${prefix}-w`, `${prefix}@work.example`, "microsoft"],
    ] as const;
    for (const [id, email, provider] of accounts) {
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO accounts (id, user_id, provider, email) VALUES (?, ?, ?, ?)",
        ).bind(id, user.id, provider, email),
        env.DB.prepare(
          "INSERT INTO calendars (id, account_id, remote_id, name, can_edit, is_default, is_source) VALUES (?, ?, ?, 'Main', 1, 1, 1)",
        ).bind(`${id}-cal`, id, `${id}-remote`),
      ]);
      await env.ACCOUNT_SYNC.getByName(id).storeTokens(
        id,
        {
          refreshToken: "r",
          accessToken: "a",
          accessExpiresAt: Date.now() + 3_600_000,
        },
        provider,
      );
    }
    return { user, cookie, g: `${prefix}-g`, w: `${prefix}-w` };
  }

  async function optionOf(source: string, target: string): Promise<unknown> {
    const row = await env.DB.prepare(
      `SELECT json_extract(r.options, '$.copyPrivateTitles') AS value FROM rules r
       JOIN calendars sc ON sc.id = r.source_calendar_id
       JOIN calendars tc ON tc.id = r.target_calendar_id
       WHERE sc.account_id = ? AND tc.account_id = ?`,
    )
      .bind(source, target)
      .first<{ value: unknown }>();
    return row?.value;
  }

  async function panel(cookie: string, from: string, to: string): Promise<string> {
    const response = await exports.default.fetch(`${BASE}/mirroring?d=${from}~${to}`, {
      headers: { cookie, "accept-language": "en" },
      redirect: "manual",
    });
    return (await response.text()).replaceAll("&quot;", '"').replaceAll("&#39;", "'");
  }

  /** The panel form of one mirroring at "title", private, plus `fields`. */
  function panelForm(from: string, to: string, fields: [string, string][] = []): URLSearchParams {
    const body = new URLSearchParams({
      scope: "direction",
      from,
      to,
      back: `/mirroring?d=${from}~${to}&saved=1`,
      copy: "title",
      who: "private",
    });
    for (const [name, value] of fields) body.append(name, value);
    return body;
  }

  function save(cookie: string, body: URLSearchParams) {
    return exports.default.fetch(`${BASE}/mirroring`, {
      method: "POST",
      redirect: "manual",
      headers: {
        cookie,
        "content-type": "application/x-www-form-urlencoded",
        "accept-language": "en",
      },
      body,
    });
  }

  const SWITCH_ON: [string, string][] = [
    ["copyPrivateTitlesShown", "1"],
    ["copyPrivateTitles", "1"],
  ];

  it("shows the switch off by default, with its hint, in a row that only titles show", async () => {
    const { user, cookie, g, w } = await setup("ptshow");
    await setDirections(env, user, [{ from: g, to: w, choice: "title", markPrivate: true }]);
    const html = await panel(cookie, g, w);
    const at = html.indexOf('name="copyPrivateTitles"');
    expect(at, "the switch").toBeGreaterThan(0);
    const start = html.lastIndexOf('<div class="mx-private-titles">', at);
    expect(start, "the row that CSS shows for titles only").toBeGreaterThan(0);
    expect(html.slice(start, at)).toContain(
      '<input type="hidden" name="copyPrivateTitlesShown" value="1"',
    );
    const input = html.slice(html.lastIndexOf("<input", at), html.indexOf(">", at) + 1);
    expect(input).toContain('role="switch"');
    expect(input).not.toContain("checked");
    const { accounts } = await loadEditorState(env, user.id);
    const name = (id: string) => accounts.find((account) => account.id === id)?.name ?? id;
    const text = en.next.mirroring.privateTitles;
    expect(html).toContain(text.label(name(g)));
    expect(html).toContain(text.hintMicrosoft(name(g), name(w)));
    expect(html).not.toContain(text.hintGoogle(name(g), name(w)));
  });

  it("stores the option from the panel form with the level, and clears it again", async () => {
    const { cookie, g, w } = await setup("ptsave");
    expect((await save(cookie, panelForm(g, w, SWITCH_ON))).status).toBe(303);
    expect(await optionOf(g, w)).toBe(1);
    expect(await panel(cookie, g, w)).toMatch(/name="copyPrivateTitles" value="1" checked/);
    // The switch is off: a checkbox that is off sends nothing, the hidden field says it was there.
    const off = panelForm(g, w, [["copyPrivateTitlesShown", "1"]]);
    expect((await save(cookie, off)).status).toBe(303);
    expect(await optionOf(g, w)).toBe(0);
  });

  it("keeps the option for a form without the switch", async () => {
    const { cookie, g, w } = await setup("ptkeep");
    await save(cookie, panelForm(g, w, SWITCH_ON));
    expect((await save(cookie, panelForm(g, w, [["blockColor", "Blue"]]))).status).toBe(303);
    expect(await optionOf(g, w)).toBe(1);
  });

  it("writes nothing for a form that shows the stored value", async () => {
    const { user, cookie, g, w } = await setup("ptquiet");
    await save(cookie, panelForm(g, w, SWITCH_ON));
    const snapshot = () =>
      env.DB.prepare(
        "SELECT (SELECT options FROM rules WHERE user_id = ?) AS options, (SELECT COUNT(*) FROM audit_events WHERE user_id = ?) AS audits",
      )
        .bind(user.id, user.id)
        .first();
    const before = await snapshot();
    expect((await save(cookie, panelForm(g, w, SWITCH_ON))).status).toBe(303);
    expect(await snapshot()).toEqual(before);
  });

  it("logs the change in the audit row of the rule", async () => {
    const { user, cookie, g, w } = await setup("ptaudit");
    await setDirections(env, user, [{ from: g, to: w, choice: "title", markPrivate: true }]);
    await save(cookie, panelForm(g, w, SWITCH_ON));
    const row = await env.DB.prepare(
      "SELECT detail FROM audit_events WHERE user_id = ? AND kind = 'rule_updated' ORDER BY id DESC",
    )
      .bind(user.id)
      .first<{ detail: string }>();
    expect(JSON.parse(row?.detail ?? "{}")).toMatchObject({
      copyPrivateTitles: "on",
    });
  });

  it("counts a changed switch in a refused form as one change", () => {
    const stored = {
      copy: "title",
      who: "private",
      workHours: false,
      hoursShown: false,
      onlyCategories: [],
      ruleSkipCategories: [],
      sourceIsGoogle: true,
      targetIsGoogle: false,
      blockColor: "",
      passCategories: [],
      copyPrivateTitles: false,
    };
    const draft = (fields: [string, string][]) => {
      const form = new FormData();
      for (const [name, value] of [["copy", "title"], ["who", "private"], ...fields]) {
        form.append(name!, value!);
      }
      return form;
    };
    expect(directionChanges(draft(SWITCH_ON), stored)).toEqual({
      count: 1,
      fields: ["copyPrivateTitles"],
    });
    expect(directionChanges(draft([["copyPrivateTitlesShown", "1"]]), stored).count).toBe(0);
    expect(directionChanges(draft([]), { ...stored, copyPrivateTitles: true }).count).toBe(0);
  });
});
