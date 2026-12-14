import type { EventChanges, EventFields, EventRefusal } from "./providers/event-write";

/**
 * The record of the event writes that an `AccountSync` instance ran for the API, so that a retry
 * with the same `requestId` answers as the first call did instead of writing again. One storage
 * value per instance holds every record of the last 24 hours. The daily cap of event writes keeps it
 * small: an account belongs to one user, and that user writes at most `EVENT_WRITES_PER_DAY` events
 * a day.
 */

/** Durable Object storage key of the records. */
export const EVENT_WRITES_KEY = "eventWriteRequests";

/** How long a finished request answers a retry. */
export const WRITE_RECORD_KEPT_MS = 24 * 60 * 60_000;

/**
 * How long a request counts as running. A provider call has its own deadline, far below this; a
 * record older than this one stayed behind after the instance stopped, and a retry may run again.
 */
export const WRITE_RUNNING_MS = 2 * 60_000;

/** A bound far above two days of writes, so that one value never grows past the storage limit. */
export const MAX_WRITE_RECORDS = 400;

/** What a finished write left at the provider. */
export type WriteDone = { providerEventId: string } | { deleted: true };

export interface WriteRecord {
  /** SHA-256 of the operation and its arguments, without the `requestId`. */
  input: string;
  /** When the request started. */
  at: number;
  /** Absent while the provider call runs. */
  done?: WriteDone;
}

export type WriteRecords = Record<string, WriteRecord>;

/** The records that still count at `now`, newest first, at most `MAX_WRITE_RECORDS`. */
export function liveRecords(stored: WriteRecords | undefined, now: number): WriteRecords {
  const entries = Object.entries(stored ?? {}).filter(([, record]) =>
    record.done ? now - record.at < WRITE_RECORD_KEPT_MS : now - record.at < WRITE_RUNNING_MS,
  );
  entries.sort(([, a], [, b]) => b.at - a.at);
  return Object.fromEntries(entries.slice(0, MAX_WRITE_RECORDS));
}

/**
 * What a request with this key and input does:
 * - "new": no record; the write runs.
 * - "replay": the same input finished; the answer repeats it.
 * - "reused": the key belongs to a request with other input.
 * - "running": the same request runs now; a second write would duplicate it.
 */
export type WriteReplay =
  | { kind: "new" }
  | { kind: "replay"; done: WriteDone }
  | { kind: "reused" }
  | { kind: "running" };

export function replayOf(records: WriteRecords, key: string, input: string): WriteReplay {
  const record = records[key];
  if (!record) return { kind: "new" };
  if (record.input !== input) return { kind: "reused" };
  return record.done ? { kind: "replay", done: record.done } : { kind: "running" };
}

/** One event write that the Worker asks an account's instance for (`AccountSync.writeEvent`). */
export interface EventWriteRequest {
  /** The user whose daily cap the write counts toward. */
  userId: string;
  /** SHA-256 of the user and the caller's `requestId`. Absent: the call has no replay. */
  requestKey?: string;
  /** SHA-256 of the operation and its arguments, without the `requestId`. */
  input: string;
  /** The provider's calendar ID. A Google one is often an email address: never log it. */
  remoteCalendarId: string;
  /** The account's address, for the mailbox zone of an all-day event at Outlook. */
  mailbox: string;
  write:
    | { kind: "create"; fields: EventFields }
    | { kind: "update"; providerEventId: string; changes: EventChanges }
    | { kind: "delete"; providerEventId: string };
}

/**
 * The answer of `AccountSync.writeEvent`. A value, never a thrown error, so that the code survives
 * the RPC boundary.
 */
export type EventWriteOutcome =
  | { done: WriteDone; replayed: boolean }
  | { refused: EventRefusal }
  | { conflict: "reused" | "running" }
  | { limit: true }
  | { throttled: number }
  | { reconnect: true }
  | { failed: true };
