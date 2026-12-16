import { base64url, fromBase64url, hmacKey } from "./session";

/**
 * The event ID that the API shows: `e1.<payload>.<mac>`. The payload names the slotmirror calendar
 * and the provider's event ID. The MAC binds both to the user that read the event, so an ID works
 * only for that user and cannot be made up. A slotmirror calendar ID, not the remote one, because a
 * Google calendar ID is often an email address.
 *
 * The MAC proves that slotmirror issued the ID to this user. Whether the calendar still belongs to
 * the user, and allows writes, is a separate check in D1.
 *
 * The key derives from `SESSION_SECRET`. If the operator rotates that secret, every event ID issued
 * before stops working: a client reads the events again to get new IDs. Sessions end the same way.
 *
 * Issuance is the first guard of the event writes: slotmirror issues an ID only for an event that
 * is no block, read through the calendar view of a source calendar with its marker, or for an event
 * that the API created. A block never gets an ID.
 *
 * The provider ID is Graph's default ID, which changes when someone moves the event to another
 * calendar: the old ID then finds nothing. Graph's ImmutableId would keep it, and the ID would then
 * name an event in a calendar that the opt-in check of `calendarId` never looked at. So a switch
 * to ImmutableId breaks the binding of an ID to its calendar.
 */
export interface EventRef {
  calendarId: string;
  providerEventId: string;
}

/** The format version. A later format gets another prefix, and this one keeps working. */
const PREFIX = "e1";

/** 128 bits of HMAC-SHA256: enough against guessing, and the ID stays short. */
const MAC_BYTES = 16;

/** No real ID comes near this; a longer value is refused before any work. */
export const MAX_EVENT_ID_LENGTH = 2048;

/** A key of its own, so that an event ID never passes as another signed value. */
const keyOf = (sessionSecret: string) => hmacKey(`${sessionSecret}\u0000event-id`);

async function macOf(sessionSecret: string, userId: string, payload: string): Promise<Uint8Array> {
  const signature = await crypto.subtle.sign(
    "HMAC",
    await keyOf(sessionSecret),
    new TextEncoder().encode(`${userId}\u0000${payload}`),
  );
  return new Uint8Array(signature, 0, MAC_BYTES);
}

/** Compare in constant time, so that the answer time tells nothing about a near miss. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return difference === 0;
}

export async function encodeEventId(
  sessionSecret: string,
  userId: string,
  ref: EventRef,
): Promise<string> {
  if (ref.calendarId === "" || ref.calendarId.includes("\n") || ref.providerEventId === "") {
    throw new Error("Event reference is incomplete");
  }
  const payload = base64url(new TextEncoder().encode(`${ref.calendarId}\n${ref.providerEventId}`));
  return `${PREFIX}.${payload}.${base64url(await macOf(sessionSecret, userId, payload))}`;
}

/**
 * The reference in an event ID, or null if the ID is malformed or was not issued to `userId`. Only
 * the spelling that `encodeEventId` writes counts.
 */
export async function decodeEventId(
  sessionSecret: string,
  userId: string,
  eventId: string,
): Promise<EventRef | null> {
  if (eventId.length > MAX_EVENT_ID_LENGTH) return null;
  const [prefix, payload, mac, ...rest] = eventId.split(".");
  if (prefix !== PREFIX || !payload || !mac || rest.length > 0) return null;
  try {
    const given = fromBase64url(mac);
    if (base64url(given) !== mac) return null;
    if (!sameBytes(given, await macOf(sessionSecret, userId, payload))) return null;
    const bytes = fromBase64url(payload);
    if (base64url(bytes) !== payload) return null;
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes);
    const cut = text.indexOf("\n");
    if (cut <= 0 || cut === text.length - 1) return null;
    return { calendarId: text.slice(0, cut), providerEventId: text.slice(cut + 1) };
  } catch {
    return null;
  }
}
