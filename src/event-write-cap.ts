import { EVENT_WRITES_PER_DAY } from "./config";

/**
 * Claim one of the user's event writes of the UTC day `day`, at most `EVENT_WRITES_PER_DAY`. The
 * count lives in the user's row of `api_usage` with the day it counts for, so a new day starts at 1
 * without a reset job. Parallel claims cannot pass the cap: the statement checks and counts at once.
 * The row may be missing for a user whose reservation was not written yet; the claim then writes it.
 */
export async function claimEventWrite(
  db: D1Database,
  userId: string,
  day: string,
  cap = EVENT_WRITES_PER_DAY,
): Promise<boolean> {
  const claimed = await db
    .prepare(
      `INSERT INTO api_usage (user_id, day, event_writes, event_writes_day) VALUES (?1, ?2, 1, ?2)
       ON CONFLICT (user_id) DO UPDATE SET
         event_writes = CASE WHEN event_writes_day = ?2 THEN event_writes + 1 ELSE 1 END,
         event_writes_day = ?2
       WHERE event_writes_day IS NULL OR event_writes_day <> ?2 OR event_writes < ?3
       RETURNING event_writes`,
    )
    .bind(userId, day, cap)
    .first();
  return claimed !== null;
}

/**
 * Give back a claim of `claimEventWrite` for a write that changed nothing at the provider: a
 * refusal, a throttled call, a refused token. A failure of another kind keeps its claim, because
 * the provider may have written.
 */
export async function returnEventWrite(db: D1Database, userId: string, day: string): Promise<void> {
  await db
    .prepare(
      `UPDATE api_usage SET event_writes = event_writes - 1
       WHERE user_id = ? AND event_writes_day = ? AND event_writes > 0`,
    )
    .bind(userId, day)
    .run();
}
