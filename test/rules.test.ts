import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setSettings } from "../src/editor";
import { en } from "../src/i18n/en";
import { BASE, signIn } from "./helpers";

async function setupCalendars(
  accountId: string,
  userId: string,
  provider: "microsoft" | "google" = "microsoft",
) {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO accounts (id, user_id, provider, email) VALUES (?, ?, ?, ?)").bind(
      accountId,
      userId,
      provider,
      `${accountId}@example.com`,
    ),
    env.DB.prepare(
      "INSERT INTO calendars (id, account_id, remote_id, name, can_edit) VALUES (?, ?, 'r-work', 'Work', 1)",
    ).bind(`${accountId}-work`, accountId),
    env.DB.prepare(
      "INSERT INTO calendars (id, account_id, remote_id, name, can_edit) VALUES (?, ?, 'r-holidays', 'Holidays', 0)",
    ).bind(`${accountId}-holidays`, accountId),
    env.DB.prepare(
      "INSERT INTO calendars (id, account_id, remote_id, name, can_edit) VALUES (?, ?, 'r-test', 'Test', 1)",
    ).bind(`${accountId}-test`, accountId),
  ]);
}

/** The options of the rule from a source calendar, as stored. */
async function optionsFrom(sourceCalendarId: string): Promise<Record<string, unknown> | null> {
  const row = await env.DB.prepare("SELECT options FROM rules WHERE source_calendar_id = ?")
    .bind(sourceCalendarId)
    .first<{ options: string }>();
  return row ? (JSON.parse(row.options) as Record<string, unknown>) : null;
}

function post(path: string, cookie: string, form: Record<string, string> = {}) {
  return exports.default.fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form).toString(),
    redirect: "manual",
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("rules", () => {
  it("creates a rule with the options from the form", async () => {
    const { user, cookie } = await signIn("owner@example.com");
    await setupCalendars("acc-r1", user.id);
    const response = await post("/rules", cookie, {
      source: "acc-r1-work",
      target: "acc-r1-test",
      detailLevel: "title",
      daysAhead: "30",
      markPrivate: "on",
    });
    expect(response.status).toBe(302);
    const rule = await env.DB.prepare("SELECT options FROM rules WHERE user_id = ?")
      .bind(user.id)
      .first<{ options: string }>();
    expect(JSON.parse(rule?.options ?? "{}")).toMatchObject({
      detailLevel: "title",
      daysAhead: 30,
      markPrivate: true,
      skipAllDay: false,
      skipTentative: false,
    });

    const event = await env.DB.prepare(
      "SELECT user_id, account_id, detail FROM audit_events WHERE kind = 'rule_created'",
    ).first<{ user_id: string; account_id: string; detail: string }>();
    expect(event).toMatchObject({ user_id: user.id, account_id: "acc-r1" });
    // The rule starts paused: its level is "off" until it is turned on. IDs and levels only.
    expect(JSON.parse(event?.detail ?? "{}")).toEqual({
      detailLevel: "title",
      daysAhead: 30,
      choice: "off",
      markPrivate: true,
      fromAccount: "acc-r1",
    });
  });

  it("records the deletion of a rule once", async () => {
    const { user, cookie } = await signIn("owner@example.com");
    await setupCalendars("acc-rdel", user.id);
    await post("/rules", cookie, { source: "acc-rdel-work", target: "acc-rdel-test" });
    const rule = await env.DB.prepare(
      "SELECT id FROM rules WHERE user_id = ? AND source_calendar_id = 'acc-rdel-work'",
    )
      .bind(user.id)
      .first<{ id: string }>();
    await post(`/rules/${rule?.id}/delete`, cookie);
    await post(`/rules/${rule?.id}/delete`, cookie);
    const { results } = await env.DB.prepare(
      "SELECT account_id FROM audit_events WHERE kind = 'rule_deleted' AND rule_id = ?",
    )
      .bind(rule?.id)
      .all<{ account_id: string }>();
    expect(results).toEqual([{ account_id: "acc-rdel" }]);
  });

  it("refuses a target calendar that is not writable, and identical calendars", async () => {
    const { user, cookie } = await signIn("owner@example.com");
    await setupCalendars("acc-r2", user.id);
    expect(
      (await post("/rules", cookie, { source: "acc-r2-work", target: "acc-r2-holidays" })).status,
    ).toBe(400);
    expect(
      (await post("/rules", cookie, { source: "acc-r2-work", target: "acc-r2-work" })).status,
    ).toBe(400);
  });

  it("refuses calendars of another user", async () => {
    const other = await signIn("other@elsewhere.org");
    await setupCalendars("acc-r3", other.user.id);
    const { cookie } = await signIn("owner@example.com");
    expect(
      (await post("/rules", cookie, { source: "acc-r3-work", target: "acc-r3-test" })).status,
    ).toBe(400);
  });

  it("does not let a user run someone else's rule", async () => {
    const other = await signIn("other@elsewhere.org");
    await setupCalendars("acc-r4", other.user.id);
    await env.DB.prepare(
      "INSERT INTO rules (id, user_id, source_calendar_id, target_calendar_id) VALUES ('rule-r4', ?, 'acc-r4-work', 'acc-r4-test')",
    )
      .bind(other.user.id)
      .run();
    const { cookie } = await signIn("owner@example.com");
    expect((await post("/rules/rule-r4/run", cookie)).status).toBe(404);
  });
});

describe("the skip list of a rule from the form", () => {
  it("stores the typed categories, for a rule inside one account", async () => {
    const { user, cookie } = await signIn("owner@example.com");
    await setupCalendars("acc-rs1", user.id);
    const response = await post("/rules", cookie, {
      source: "acc-rs1-work",
      target: "acc-rs1-test",
      detailLevel: "busy",
      daysAhead: "365",
      markPrivate: "on",
      ruleSkipCategories: "Work Blocker, Arbeitsblock",
    });
    expect(response.status).toBe(302);
    expect(await optionsFrom("acc-rs1-work")).toMatchObject({
      ruleSkipCategories: ["Work Blocker", "Arbeitsblock"],
      detailLevel: "busy",
      daysAhead: 365,
      markPrivate: true,
      skipFree: true,
      skipTentative: false,
      skipDeclined: true,
      skipAllDay: false,
    });
  });

  it("stores the typed and the ticked colours of a Google source", async () => {
    const { user, cookie } = await signIn("owner@example.com");
    await setupCalendars("acc-rs2", user.id, "google");
    const response = await post("/rules", cookie, {
      source: "acc-rs2-work",
      target: "acc-rs2-test",
      ruleSkipCategories: "color:11",
      skipColor: "color:8",
    });
    expect(response.status).toBe(302);
    expect(await optionsFrom("acc-rs2-work")).toMatchObject({
      ruleSkipCategories: ["color:11", "color:8"],
    });
  });

  it("refuses names for a Google source and stores no rule", async () => {
    const { user, cookie } = await signIn("owner@example.com");
    await setupCalendars("acc-rs3", user.id, "google");
    const response = await post("/rules", cookie, {
      source: "acc-rs3-work",
      target: "acc-rs3-test",
      ruleSkipCategories: "Work Blocker",
    });
    expect(response.status).toBe(400);
    expect(await response.text()).toBe(en.editor.onlyCategoriesGoogle);
    expect(await optionsFrom("acc-rs3-work")).toBeNull();
  });

  it("keeps the list, the level and the event filters through a save of the settings", async () => {
    const { user, cookie } = await signIn("owner@example.com");
    await setupCalendars("acc-rs4", user.id);
    await post("/rules", cookie, {
      source: "acc-rs4-work",
      target: "acc-rs4-test",
      detailLevel: "busy",
      daysAhead: "365",
      markPrivate: "on",
      ruleSkipCategories: "Work Blocker",
    });
    await setSettings(env, user, {
      skipAllDay: false,
      skipTentative: true,
      markPrivate: true,
      blockTitle: "Belegt",
      skipCategories: ["Privat"],
    });
    // The settings for all rules replace the title, the tentative filter and the shared list.
    expect(await optionsFrom("acc-rs4-work")).toMatchObject({
      ruleSkipCategories: ["Work Blocker"],
      detailLevel: "busy",
      daysAhead: 365,
      markPrivate: true,
      skipFree: true,
      skipDeclined: true,
      skipAllDay: false,
      blockTitle: "Belegt",
      skipTentative: true,
      skipCategories: ["Privat"],
    });
  });
});

describe("calendar refresh", () => {
  it("offers only the account's own calendars as targets, not calendars shared by others", async () => {
    const { user, cookie } = await signIn("owner@example.com");
    await env.DB.prepare(
      "INSERT INTO accounts (id, user_id, provider, email) VALUES ('acc-share', ?, 'microsoft', 'me@example.com')",
    )
      .bind(user.id)
      .run();
    await env.ACCOUNT_SYNC.getByName("acc-share").storeTokens("acc-share", {
      refreshToken: "r",
      accessToken: "a",
      accessExpiresAt: Date.now() + 3_600_000,
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/me?")) return Response.json({ mail: "Me@Example.com" });
      return Response.json({
        value: [
          {
            id: "own",
            name: "Calendar",
            canEdit: true,
            isDefaultCalendar: true,
            owner: { address: "me@example.com" },
          },
          {
            id: "shared",
            name: "Colleague",
            canEdit: true,
            owner: { address: "colleague@example.com" },
          },
        ],
      });
    });
    expect((await post("/rules/calendars/refresh", cookie)).status).toBe(302);
    const { results } = await env.DB.prepare(
      "SELECT remote_id AS id, can_edit AS canEdit FROM calendars WHERE account_id = 'acc-share' ORDER BY remote_id",
    ).all<{ id: string; canEdit: number }>();
    expect(results).toEqual([
      { id: "own", canEdit: 1 },
      { id: "shared", canEdit: 0 },
    ]);
  });
});

describe("pause and enable", () => {
  it("creates rules paused, keeps them out of the cron, and turns them on", async () => {
    const { user, cookie } = await signIn("owner@example.com");
    await setupCalendars("acc-t1", user.id);
    await post("/rules", cookie, { source: "acc-t1-work", target: "acc-t1-test" });
    const rule = await env.DB.prepare(
      "SELECT id, enabled FROM rules WHERE source_calendar_id = 'acc-t1-work'",
    ).first<{ id: string; enabled: number }>();
    expect(rule?.enabled).toBe(0);
    const { rulesTargetingAccount } = await import("../src/sync/rules");
    expect(await rulesTargetingAccount(env, "acc-t1")).toEqual([]);

    expect((await post(`/rules/${rule?.id}/enable`, cookie)).status).toBe(302);
    expect(await rulesTargetingAccount(env, "acc-t1")).toEqual([rule?.id]);
    const audit = await env.DB.prepare(
      "SELECT kind FROM audit_events WHERE rule_id = ? ORDER BY id DESC",
    )
      .bind(rule?.id)
      .first<{ kind: string }>();
    expect(audit?.kind).toBe("rule_enabled");

    expect((await post(`/rules/${rule?.id}/pause`, cookie)).status).toBe(302);
    expect(await rulesTargetingAccount(env, "acc-t1")).toEqual([]);
  });

  it("does not let a user switch someone else's rule", async () => {
    const other = await signIn("other@elsewhere.org");
    await setupCalendars("acc-t2", other.user.id);
    await env.DB.prepare(
      "INSERT INTO rules (id, user_id, source_calendar_id, target_calendar_id, enabled) VALUES ('rule-t2', ?, 'acc-t2-work', 'acc-t2-test', 0)",
    )
      .bind(other.user.id)
      .run();
    const { cookie } = await signIn("owner@example.com");
    await post("/rules/rule-t2/enable", cookie);
    const row = await env.DB.prepare("SELECT enabled FROM rules WHERE id = 'rule-t2'").first<{
      enabled: number;
    }>();
    expect(row?.enabled).toBe(0);
  });
});

describe("legacy rule form and the default block title", () => {
  const postDe = (cookie: string, form: Record<string, string>) =>
    exports.default.fetch(`${BASE}/rules`, {
      method: "POST",
      headers: {
        cookie,
        "accept-language": "de",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams(form).toString(),
      redirect: "manual",
    });
  const storedTitle = async (userId: string) =>
    (
      await env.DB.prepare(
        "SELECT json_extract(sync_settings, '$.blockTitle') AS title FROM users WHERE id = ?",
      )
        .bind(userId)
        .first<{ title: string | null }>()
    )?.title;

  it("stores the German default title with the first rule", async () => {
    const { user, cookie } = await signIn("title-de@org.example");
    await setupCalendars("acc-lt1", user.id);
    expect(await storedTitle(user.id)).toBeNull();
    expect((await postDe(cookie, { source: "acc-lt1-work", target: "acc-lt1-test" })).status).toBe(
      302,
    );
    expect(await storedTitle(user.id)).toBe("Belegt");
    expect(await optionsFrom("acc-lt1-work")).toMatchObject({ blockTitle: "Belegt" });
  });

  it("keeps a title that the user stored", async () => {
    const { user, cookie } = await signIn("title-own@org.example");
    await setupCalendars("acc-lt2", user.id);
    await env.DB.prepare(
      "UPDATE users SET sync_settings = json_set(sync_settings, '$.blockTitle', 'Focus') WHERE id = ?",
    )
      .bind(user.id)
      .run();
    await postDe(cookie, { source: "acc-lt2-work", target: "acc-lt2-test" });
    expect(await storedTitle(user.id)).toBe("Focus");
    expect(await optionsFrom("acc-lt2-work")).toMatchObject({ blockTitle: "Focus" });
  });

  it("gives a rule of a user with rules the stored title, not the schema default", async () => {
    const { user, cookie } = await signIn("title-more@org.example");
    await setupCalendars("acc-lt3", user.id);
    await env.DB.prepare(
      "UPDATE users SET sync_settings = json_set(sync_settings, '$.blockTitle', 'Belegt') WHERE id = ?",
    )
      .bind(user.id)
      .run();
    await postDe(cookie, { source: "acc-lt3-work", target: "acc-lt3-test" });
    await postDe(cookie, { source: "acc-lt3-test", target: "acc-lt3-work" });
    expect(await optionsFrom("acc-lt3-test")).toMatchObject({ blockTitle: "Belegt" });
  });
});
