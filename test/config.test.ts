import { describe, expect, it } from "vitest";
import * as z from "zod/mini";
import { parseRuleOptions, ruleOptionsSchema, setupStatus } from "../src/config";

describe("parseRuleOptions", () => {
  it("fills defaults for an empty object", () => {
    expect(parseRuleOptions("{}")).toEqual({
      detailLevel: "busy",
      copyPrivateTitles: false,
      blockTitle: "Busy",
      daysAhead: 90,
      skipAllDay: false,
      skipFree: true,
      skipTentative: false,
      skipDeclined: true,
      skipCategories: [],
      ruleSkipCategories: [],
      onlyCategories: [],
      workDays: [1, 2, 3, 4, 5, 6, 7],
      workStart: "",
      workEnd: "",
      workTimeZone: "",
      markPrivate: true,
      blockColor: "",
      passCategories: [],
      bufferBefore: 0,
      bufferAfter: 0,
    });
  });

  it("drops the removed origin note options of a stored rule", () => {
    const stored =
      '{"detailLevel": "title", "showOrigin": true, "linkOrigin": true, "originLocale": "de"}';
    const options = parseRuleOptions(stored);
    expect(options.detailLevel).toBe("title");
    expect(Object.keys(options)).not.toEqual(
      expect.arrayContaining(["showOrigin", "linkOrigin", "originLocale"]),
    );
  });

  it("reads passed categories with a blank target by default", () => {
    const options = parseRuleOptions(
      '{"passCategories": [{"from": "Focus"}, {"from": "color:5", "to": "Fokus"}]}',
    );
    expect(options.passCategories).toEqual([
      { from: "Focus", to: "", tentative: false },
      { from: "color:5", to: "Fokus", tentative: false },
    ]);
    expect(() => parseRuleOptions('{"passCategories": [{"to": "Focus"}]}')).toThrow();
    const many = JSON.stringify({ passCategories: Array(51).fill({ from: "a" }) });
    expect(() => parseRuleOptions(many)).toThrow();
  });

  it("lets a Worker without passed categories read options that have them", () => {
    // The previous Worker has the same object schema without the field. z.object drops unknown
    // keys, so a rollback after a save with passed categories still reads the rule.
    const { passCategories: _, ...previousShape } = ruleOptionsSchema.shape;
    const previous = z.object(previousShape);
    const stored = { detailLevel: "title", passCategories: [{ from: "Focus", to: "" }] };
    const parsed = previous.parse(stored);
    expect(parsed.detailLevel).toBe("title");
    expect(parsed).not.toHaveProperty("passCategories");
    // Control: a strict copy refuses the same input, so the test reads the key handling.
    expect(() => z.strictObject(previousShape).parse(stored)).toThrow();
  });

  it("reads the tentative mark of a passed category, false by default", () => {
    const options = parseRuleOptions(
      '{"passCategories": [{"from": "color:5", "to": "Focus", "tentative": true}, {"from": "a"}]}',
    );
    expect(options.passCategories).toEqual([
      { from: "color:5", to: "Focus", tentative: true },
      { from: "a", to: "", tentative: false },
    ]);
    expect(() =>
      parseRuleOptions('{"passCategories": [{"from": "a", "tentative": "yes"}]}'),
    ).toThrow();
  });

  it("lets a Worker without the tentative mark read passed categories that have it", () => {
    // The previous Worker has the same pair object without the key. z.object drops unknown keys,
    // so a rollback after a save with a tentative row still reads the rule.
    const previousPair = { from: z.string(), to: z._default(z.string(), "") };
    const previous = z.object({ passCategories: z.array(z.object(previousPair)) });
    const stored = { passCategories: [{ from: "color:5", to: "Focus", tentative: true }] };
    expect(previous.parse(stored)).toEqual({ passCategories: [{ from: "color:5", to: "Focus" }] });
    // Control: a strict pair refuses the same input, so the test reads the key handling.
    const strict = z.object({ passCategories: z.array(z.strictObject(previousPair)) });
    expect(() => strict.parse(stored)).toThrow();
  });

  it("accepts buffers from 0 to 240 whole minutes", () => {
    expect(parseRuleOptions('{"bufferBefore": 240, "bufferAfter": 15}')).toMatchObject({
      bufferBefore: 240,
      bufferAfter: 15,
    });
    for (const value of ["241", "-1", "1.5", '"15"']) {
      expect(() => parseRuleOptions(`{"bufferBefore": ${value}}`)).toThrow();
      expect(() => parseRuleOptions(`{"bufferAfter": ${value}}`)).toThrow();
    }
  });

  it("rejects a window beyond 365 days", () => {
    expect(() => parseRuleOptions('{"daysAhead": 366}')).toThrow();
  });

  it("rejects an unknown detail level", () => {
    expect(() => parseRuleOptions('{"detailLevel": "everything"}')).toThrow();
  });

  it("rejects a blank block title", () => {
    expect(() => parseRuleOptions('{"blockTitle": "   "}')).toThrow();
  });
});

describe("setupStatus", () => {
  const complete = {
    ALLOWED_EMAILS: "owner@example.com",
    ALLOWED_DOMAINS: "",
    ALLOWED_TENANT_IDS: "",
    ADMIN_EMAILS: "",
    SESSION_SECRET: "s".repeat(32),
    TOKEN_ENCRYPTION_KEY: btoa("k".repeat(32)),
    MICROSOFT_CLIENT_ID: "id",
    MICROSOFT_CLIENT_SECRET: "secret",
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
  } as Env;

  it("is ready with owners, secrets and one provider", () => {
    expect(setupStatus(complete).ready).toBe(true);
  });

  it("is not ready if the encryption key has the wrong length", () => {
    const status = setupStatus({ ...complete, TOKEN_ENCRYPTION_KEY: btoa("short") });
    expect(status.tokenEncryptionKey).toBe(false);
    expect(status.ready).toBe(false);
  });

  it("is not ready if nobody may sign in", () => {
    const status = setupStatus({ ...complete, ALLOWED_EMAILS: "not-an-email" });
    expect(status.accessConfigured).toBe(false);
    expect(status.ready).toBe(false);
  });

  it("is ready with only a domain", () => {
    expect(
      setupStatus({ ...complete, ALLOWED_EMAILS: "", ALLOWED_DOMAINS: "example.com" }).ready,
    ).toBe(true);
  });

  it("is not ready without any provider", () => {
    expect(setupStatus({ ...complete, MICROSOFT_CLIENT_SECRET: "" }).ready).toBe(false);
  });
});
