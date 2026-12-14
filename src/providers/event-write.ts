import type { ShowAs } from "../sync/types";

/** The statuses that a written event can show. `unknown` is a read value only. */
export type WritableShowAs = Exclude<ShowAs, "unknown">;

/**
 * The fields of an event that slotmirror writes for a user. No attendees and no recurrence: an
 * invitation reaches other people at once and cannot be taken back, and V1 writes single events.
 */
export interface EventFields {
  subject: string;
  /** ISO 8601 UTC instant, or `YYYY-MM-DD` for an all-day event. */
  start: string;
  /** Exclusive: the instant or day after the event. Same form as `start`. */
  end: string;
  allDay: boolean;
  /**
   * IANA zone that the provider shows a timed event in. Google keeps it; Graph writes UTC, because
   * it accepts only Windows names and a short list of IANA names. Absent: UTC.
   */
  timeZone?: string;
  location: string;
  /** Plain text. */
  body: string;
  showAs: WritableShowAs;
  isPrivate: boolean;
}

/** Times change together, so that a provider never stores a start of one kind and an end of another. */
export type EventSpan = Pick<EventFields, "start" | "end" | "allDay" | "timeZone">;

/** The changes of an update. A field that is absent stays as it is. */
export interface EventChanges {
  subject?: string;
  times?: EventSpan;
  location?: string;
  body?: string;
  showAs?: WritableShowAs;
  isPrivate?: boolean;
}

/** The event that a create or an update wrote. */
export interface WrittenEvent {
  /** The provider's event ID. */
  id: string;
}

/** Why the client refuses to change an existing event. */
export type EventRefusal =
  | "not_found"
  | "cancelled"
  | "slotmirror_block"
  | "series_master"
  | "has_attendees";

/**
 * A write that the client refused before it changed anything. The message holds the code only, so
 * that it says the same after it crossed a Durable Object boundary and holds no event content.
 */
export class EventWriteRefused extends Error {
  constructor(readonly code: EventRefusal) {
    super(`Event write refused: ${code}`);
    this.name = "EventWriteRefused";
  }
}

/** What the guard needs to know of an existing event, read from the provider just before a write. */
export interface WriteTarget {
  cancelled: boolean;
  /** The event carries a slotmirror marker, current or legacy: it is a block that a rule wrote. */
  isBlock: boolean;
  isSeriesMaster: boolean;
  /** The event has an attendee other than the account itself. */
  hasOtherAttendees: boolean;
}

/**
 * The reason to refuse a change of `target`, or null if the change may run.
 *
 * - A block belongs to its rule; the next run would write it back or the change would end up in a
 *   copy of somebody's event.
 * - A series master would change or delete every occurrence. A single occurrence is fine.
 * - A change to an event with attendees sends an update or a cancellation to them.
 */
export function writeRefusal(target: WriteTarget): EventRefusal | null {
  if (target.cancelled) return "cancelled";
  if (target.isBlock) return "slotmirror_block";
  if (target.isSeriesMaster) return "series_master";
  if (target.hasOtherAttendees) return "has_attendees";
  return null;
}

/**
 * Whether a rule of this deployment wrote the event with this provider ID: `AccountSync` answers
 * from the IDs that its rules wrote in the last minutes (`recentWrites`).
 *
 * A block meets three checks before a write. First, the API issues no event ID for a block (see
 * `encodeEventId`). Then this check, for a fresh block that a rule wrote in the last minutes. Last,
 * the marker that the provider read before the write shows. slotmirror keeps no lasting map of
 * block IDs.
 */
export type OwnBlockCheck = (providerEventId: string) => boolean | Promise<boolean>;

/** Throw `EventWriteRefused` if a rule wrote the event, before any provider call. */
export async function refuseOwnBlock(isOwnBlock: OwnBlockCheck, eventId: string): Promise<void> {
  if (await isOwnBlock(eventId)) throw new EventWriteRefused("slotmirror_block");
}

/** Throw `EventWriteRefused` if `target` may not change. */
export function assertWritable(target: WriteTarget): void {
  const refusal = writeRefusal(target);
  if (refusal) throw new EventWriteRefused(refusal);
}

/**
 * The provider's key for a create, from the caller's idempotency key: lowercase hex SHA-256. Graph
 * takes it as `transactionId`; Google takes it as the event ID, whose characters must be base32hex
 * (`a-v`, `0-9`), of which hex is a subset.
 */
export async function providerIdempotencyKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
