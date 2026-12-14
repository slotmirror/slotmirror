import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { de } from "../src/i18n/de";
import { en } from "../src/i18n/en";
import { BASE, signIn } from "./helpers";

type Provider = "microsoft" | "google";

/** An account with a main calendar and a second one, so that a rule can stay inside the account. */
async function addAccount(userId: string, id: string, provider: Provider) {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO accounts (id, user_id, provider, email) VALUES (?, ?, ?, ?)").bind(
      id,
      userId,
      provider,
      `${id}@work.example`,
    ),
    env.DB.prepare(
      "INSERT INTO calendars (id, account_id, remote_id, name, can_edit, is_default, is_source) VALUES (?, ?, ?, 'Main', 1, 1, 1)",
    ).bind(`${id}-main`, id, `${id}-main-remote`),
    env.DB.prepare(
      "INSERT INTO calendars (id, account_id, remote_id, name, can_edit, is_default, is_source) VALUES (?, ?, ?, 'Test', 1, 0, 0)",
    ).bind(`${id}-test`, id, `${id}-test-remote`),
  ]);
}

/** A rule that no direction covers: from the main calendar of an account into its second one. */
async function addOtherRule(userId: string, id: string, account: string, options = "{}") {
  await env.DB.prepare(
    "INSERT INTO rules (id, user_id, source_calendar_id, target_calendar_id, options, enabled) VALUES (?, ?, ?, ?, ?, 0)",
  )
    .bind(id, userId, `${account}-main`, `${account}-test`, options)
    .run();
}

async function setup(prefix: string) {
  const { user, cookie } = await signIn(`${prefix}@org.example`);
  await addAccount(user.id, `${prefix}-w`, "microsoft");
  await addAccount(user.id, `${prefix}-g`, "google");
  await addOtherRule(user.id, `${prefix}-rule`, `${prefix}-w`);
  await addOtherRule(user.id, `${prefix}-grule`, `${prefix}-g`);
  return { user, cookie, rule: `${prefix}-rule`, googleRule: `${prefix}-grule` };
}

async function storedOptions(ruleId: string): Promise<Record<string, unknown>> {
  const row = await env.DB.prepare("SELECT options FROM rules WHERE id = ?")
    .bind(ruleId)
    .first<{ options: string }>();
  return JSON.parse(row?.options ?? "{}") as Record<string, unknown>;
}

function get(path: string, cookie: string, language = "en") {
  return exports.default.fetch(`${BASE}${path}`, {
    headers: { cookie, "accept-language": language },
    redirect: "manual",
  });
}

function postForm(fields: Record<string, string | string[]>, cookie: string) {
  const body = new URLSearchParams();
  for (const [name, value] of Object.entries(fields)) {
    for (const entry of Array.isArray(value) ? value : [value]) body.append(name, entry);
  }
  return exports.default.fetch(`${BASE}/mirroring`, {
    method: "POST",
    redirect: "manual",
    headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
    body,
  });
}

function ruleForm(
  ruleId: string,
  version: string | null,
  extra: Record<string, string | string[]>,
) {
  return {
    scope: "rule",
    ruleId,
    back: `/mirroring?r=${ruleId}&saved=1`,
    ...(version === null ? {} : { v: version }),
    ruleSkipCategoriesShown: "1",
    ...extra,
  };
}

/** The version the panel of a rule was drawn with. */
async function panelVersion(ruleId: string, cookie: string): Promise<string> {
  const html = await (await get(`/mirroring?r=${ruleId}`, cookie)).text();
  const match = html.match(/name="v" value="([^"]+)"/);
  if (!match?.[1]) throw new Error("the panel has no version");
  return match[1];
}

beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(
    async () => new Response("unexpected", { status: 500 }),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("other rules on the mirroring page", () => {
  it("lists a rule that no direction covers and links to its panel", async () => {
    const { cookie, rule } = await setup("orlist");
    const html = await (await get("/mirroring", cookie)).text();
    expect(html).toContain(en.next.mirroring.otherRules.title);
    expect(html).toContain(`href="/mirroring?r=${rule}"`);
  });

  it("shows no group when every rule belongs to a direction", async () => {
    const { cookie } = await signIn("ornone@org.example");
    const html = await (await get("/mirroring", cookie)).text();
    expect(html).not.toContain(en.next.mirroring.otherRules.title);
  });

  it("shows the stored skip list in the panel, and its count as a tag in the list", async () => {
    const { user, cookie } = await signIn("orshow@org.example");
    await addAccount(user.id, "orshow-w", "microsoft");
    await addOtherRule(
      user.id,
      "orshow-rule",
      "orshow-w",
      '{"ruleSkipCategories":["Work Blocker"]}',
    );
    const panel = await (await get("/mirroring?r=orshow-rule", cookie)).text();
    expect(panel).toContain(en.next.mirroring.skip.categories);
    expect(panel).toMatch(/name="ruleSkipCategories"[^>]*value="Work Blocker"/);
    expect(panel).toContain(en.next.mirroring.tags.skippedCategories(1));
  });

  it("words the panel in German", async () => {
    const { cookie, rule } = await setup("orde");
    const html = await (await get(`/mirroring?r=${rule}`, cookie, "de")).text();
    expect(html).toContain(de.next.mirroring.skip.categories);
    expect(html).toContain(de.next.mirroring.otherRules.title);
  });

  it("draws no panel for a rule of another user", async () => {
    const owner = await signIn("orpeek-owner@org.example");
    await addAccount(owner.user.id, "orpeek-w", "microsoft");
    await addOtherRule(
      owner.user.id,
      "orpeek-rule",
      "orpeek-w",
      '{"ruleSkipCategories":["Secret"]}',
    );
    const { cookie } = await signIn("orpeek@org.example");
    const html = await (await get("/mirroring?r=orpeek-rule", cookie)).text();
    expect(html).not.toContain('name="ruleSkipCategories"');
    expect(html).not.toContain("Secret");
  });

  it("offers colour boxes for a Google source", async () => {
    const { cookie, googleRule } = await setup("orgoogle");
    const html = await (await get(`/mirroring?r=${googleRule}`, cookie)).text();
    expect(html).toContain(en.next.mirroring.skip.colors);
    expect(html).toContain('name="skipColor"');
  });
});

describe("saving the skip list of another rule", () => {
  it("stores the typed names and keeps every other option", async () => {
    const { cookie, rule } = await setup("orsave");
    const version = await panelVersion(rule, cookie);
    const response = await postForm(
      ruleForm(rule, version, { ruleSkipCategories: "Work Blocker, Arbeitsblock" }),
      cookie,
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(`/mirroring?r=${rule}&saved=1`);
    expect(await storedOptions(rule)).toMatchObject({
      ruleSkipCategories: ["Work Blocker", "Arbeitsblock"],
      detailLevel: "busy",
      skipCategories: [],
    });
  });

  it("clears the list with an empty field", async () => {
    const { user, cookie } = await signIn("orclear@org.example");
    await addAccount(user.id, "orclear-w", "microsoft");
    await addOtherRule(
      user.id,
      "orclear-rule",
      "orclear-w",
      '{"ruleSkipCategories":["Work Blocker"]}',
    );
    const version = await panelVersion("orclear-rule", cookie);
    const response = await postForm(
      ruleForm("orclear-rule", version, { ruleSkipCategories: "" }),
      cookie,
    );
    expect(response.status).toBe(303);
    expect(await storedOptions("orclear-rule")).toMatchObject({ ruleSkipCategories: [] });
  });

  it("stores a chosen colour of a Google source", async () => {
    const { cookie, googleRule } = await setup("orcolor");
    const version = await panelVersion(googleRule, cookie);
    const response = await postForm(
      ruleForm(googleRule, version, { skipColor: ["color:8"] }),
      cookie,
    );
    expect(response.status).toBe(303);
    expect(await storedOptions(googleRule)).toMatchObject({ ruleSkipCategories: ["color:8"] });
  });

  it("refuses a name for a Google source at its field and stores nothing", async () => {
    const { cookie, googleRule } = await setup("orgname");
    const version = await panelVersion(googleRule, cookie);
    const response = await postForm(
      ruleForm(googleRule, version, { ruleSkipCategories: "Work Blocker" }),
      cookie,
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(en.next.mirroring.fieldErrors.onlyGoogle);
    expect(await storedOptions(googleRule)).toEqual({});
  });

  it("keeps the other options of a rule that has its own", async () => {
    const { user, cookie } = await signIn("orkeep@org.example");
    await addAccount(user.id, "orkeep-w", "microsoft");
    await addOtherRule(
      user.id,
      "orkeep-rule",
      "orkeep-w",
      '{"detailLevel":"title","onlyCategories":["Team"],"blockColor":"red"}',
    );
    const version = await panelVersion("orkeep-rule", cookie);
    await postForm(
      ruleForm("orkeep-rule", version, { ruleSkipCategories: "Work Blocker" }),
      cookie,
    );
    expect(await storedOptions("orkeep-rule")).toMatchObject({
      ruleSkipCategories: ["Work Blocker"],
      detailLevel: "title",
      onlyCategories: ["Team"],
      blockColor: "red",
    });
  });

  it("leaves the list alone if the form does not carry the field", async () => {
    const { user, cookie } = await signIn("ornofield@org.example");
    await addAccount(user.id, "ornofield-w", "microsoft");
    await addOtherRule(
      user.id,
      "ornofield-rule",
      "ornofield-w",
      '{"ruleSkipCategories":["Work Blocker"]}',
    );
    const version = await panelVersion("ornofield-rule", cookie);
    const { ruleSkipCategoriesShown: _shown, ...form } = ruleForm("ornofield-rule", version, {});
    const response = await postForm(form, cookie);
    expect(response.status).toBe(303);
    expect(await storedOptions("ornofield-rule")).toMatchObject({
      ruleSkipCategories: ["Work Blocker"],
    });
  });

  it("refuses a rule of another user and leaves it unchanged", async () => {
    const owner = await signIn("orowner@org.example");
    await addAccount(owner.user.id, "orowner-w", "microsoft");
    await addOtherRule(owner.user.id, "orowner-rule", "orowner-w");
    const { cookie } = await signIn("orintruder@org.example");
    const response = await postForm(
      ruleForm("orowner-rule", null, { ruleSkipCategories: "Work Blocker" }),
      cookie,
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain(en.next.mirroring.notSaved.gone);
    expect(await storedOptions("orowner-rule")).toEqual({});
  });

  it("answers 409 and stores nothing if the rule changed after the panel was drawn", async () => {
    const { cookie, rule } = await setup("orstale");
    const version = await panelVersion(rule, cookie);
    await env.DB.prepare("UPDATE rules SET options = ? WHERE id = ?")
      .bind('{"ruleSkipCategories":["Other"]}', rule)
      .run();
    const response = await postForm(
      ruleForm(rule, version, { ruleSkipCategories: "Work Blocker" }),
      cookie,
    );
    expect(response.status).toBe(409);
    expect(await storedOptions(rule)).toMatchObject({ ruleSkipCategories: ["Other"] });
  });

  it("records the change in the audit log without a category name", async () => {
    const { cookie, rule } = await setup("oraudit");
    const version = await panelVersion(rule, cookie);
    await postForm(ruleForm(rule, version, { ruleSkipCategories: "Secret Name" }), cookie);
    const rows = await env.DB.prepare("SELECT kind, detail FROM audit_events WHERE rule_id = ?")
      .bind(rule)
      .all<{ kind: string; detail: string }>();
    expect(rows.results.map((row) => row.kind)).toContain("rule_updated");
    expect(JSON.stringify(rows.results)).not.toContain("Secret Name");
  });

  it("keeps the list when the settings for all mirrorings are saved", async () => {
    const { user, cookie } = await signIn("orsettings@org.example");
    await addAccount(user.id, "orsettings-w", "microsoft");
    await addOtherRule(
      user.id,
      "orsettings-rule",
      "orsettings-w",
      '{"ruleSkipCategories":["Work Blocker"]}',
    );
    const response = await postForm(
      { scope: "all", back: "/mirroring?d=all&saved=1", daysAhead: "90", blockTitle: "Busy" },
      cookie,
    );
    expect(response.status).toBe(303);
    expect(await storedOptions("orsettings-rule")).toMatchObject({
      ruleSkipCategories: ["Work Blocker"],
    });
  });
});
