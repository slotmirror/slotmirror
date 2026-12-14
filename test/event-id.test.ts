import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { decodeEventId, encodeEventId, MAX_EVENT_ID_LENGTH } from "../src/event-id";
import { ownedCalendar } from "../src/read-model";
import { base64url } from "../src/session";
import { signIn } from "./helpers";

const SECRET = env.SESSION_SECRET;
const REF = { calendarId: "cal-1", providerEventId: "AAMkAD+x/y==_occurrence" };

/** A user with one Microsoft account and one calendar, all named after `prefix`. */
async function userWithCalendar(email: string, prefix: string) {
  const { user } = await signIn(email);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO accounts (id, user_id, provider, email) VALUES (?, ?, 'microsoft', ?)",
    ).bind(`${prefix}-acc`, user.id, `${prefix}@work.example`),
    env.DB.prepare(
      "INSERT INTO calendars (id, account_id, remote_id, name, can_edit) VALUES (?, ?, ?, 'Main', 1)",
    ).bind(`${prefix}-cal`, `${prefix}-acc`, `${prefix}@work.example`),
  ]);
  return { userId: user.id, calendarId: `${prefix}-cal`, accountId: `${prefix}-acc` };
}

describe("event IDs", () => {
  it("decode to the reference they were made from, for the same user", async () => {
    const id = await encodeEventId(SECRET, "user-a", REF);

    expect(id).toMatch(/^e1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
    expect(id).not.toContain(REF.providerEventId);
    expect(await decodeEventId(SECRET, "user-a", id)).toEqual(REF);
  });

  it("are stable for one user and differ between users", async () => {
    const first = await encodeEventId(SECRET, "user-a", REF);
    expect(await encodeEventId(SECRET, "user-a", REF)).toBe(first);
    expect(await encodeEventId(SECRET, "user-b", REF)).not.toBe(first);
  });

  it("decode to nothing for another user", async () => {
    const id = await encodeEventId(SECRET, "user-a", REF);
    expect(await decodeEventId(SECRET, "user-b", id)).toBeNull();
  });

  it("decode to nothing under another secret", async () => {
    const id = await encodeEventId(SECRET, "user-a", REF);
    expect(await decodeEventId(`${SECRET}x`, "user-a", id)).toBeNull();
  });

  it("refuse a changed payload, a changed MAC and any other spelling", async () => {
    const id = await encodeEventId(SECRET, "user-a", REF);
    const [, payload, mac] = id.split(".");
    const otherPayload = base64url(new TextEncoder().encode("cal-2\nAAMkAD+x/y==_occurrence"));
    const flipped = `${mac?.slice(0, -2)}${mac?.endsWith("AA") ? "AB" : "AA"}`;
    for (const bad of [
      `e1.${otherPayload}.${mac}`,
      `e1.${payload}.${flipped}`,
      `e2.${payload}.${mac}`,
      `${id}.x`,
      `e1.${payload}`,
      `e1.${payload}=.${mac}`,
      `e1.${payload}.${mac}=`,
      "",
      "e1..",
      `e1.${"A".repeat(MAX_EVENT_ID_LENGTH)}.${mac}`,
    ]) {
      expect(await decodeEventId(SECRET, "user-a", bad)).toBeNull();
    }
  });

  it("refuse an incomplete reference", async () => {
    await expect(
      encodeEventId(SECRET, "u", { calendarId: "", providerEventId: "e" }),
    ).rejects.toThrow();
    await expect(
      encodeEventId(SECRET, "u", { calendarId: "a\nb", providerEventId: "e" }),
    ).rejects.toThrow();
    await expect(
      encodeEventId(SECRET, "u", { calendarId: "c", providerEventId: "" }),
    ).rejects.toThrow();
  });

  it("never resolve a calendar of another user", async () => {
    const owner = await userWithCalendar("owner@example.com", "eid-owner");
    const other = await userWithCalendar("other@elsewhere.org", "eid-other");
    const ref = { calendarId: owner.calendarId, providerEventId: "ev1" };

    // The owner's ID resolves for the owner, to the owner's account.
    const ownersId = await encodeEventId(SECRET, owner.userId, ref);
    const decoded = await decodeEventId(SECRET, owner.userId, ownersId);
    expect(decoded).toEqual(ref);
    expect(await ownedCalendar(env.DB, owner.userId, ref.calendarId)).toEqual({
      calendarId: owner.calendarId,
      accountId: owner.accountId,
      remoteId: "eid-owner@work.example",
      provider: "microsoft",
      canEdit: true,
      eventsWrite: false,
      email: "eid-owner@work.example",
      needsReconnect: false,
    });

    // Another user cannot use the owner's ID.
    expect(await decodeEventId(SECRET, other.userId, ownersId)).toBeNull();

    // An ID that names the owner's calendar but was issued to the other user still finds no
    // calendar for that user.
    const misissued = await encodeEventId(SECRET, other.userId, ref);
    expect(await decodeEventId(SECRET, other.userId, misissued)).toEqual(ref);
    expect(await ownedCalendar(env.DB, other.userId, ref.calendarId)).toBeNull();

    // Control: the other user's own calendar resolves for that user.
    expect(await ownedCalendar(env.DB, other.userId, other.calendarId)).toMatchObject({
      accountId: other.accountId,
    });
  });
});
