import { claimSyncRequest } from "./api-tokens";
import { recordAudit } from "./audit";
import { parseRuleOptions, type RuleOptions } from "./config";
import { detailLevelFor } from "./detail-policy";
import { accountSync } from "./durable";
import { fromAccountDetail, levelAuditDetail, previousDetail, queueRemoval } from "./editor";
import { carrier, log } from "./telemetry";
import type { CurrentUser } from "./users";

/**
 * Pause and resume one rule, and the sync requests of a user, for the rules page and the API. Both
 * call the same functions, so that a pause through an agent writes the same rows and audit entries
 * as a click. Nothing here calls a provider: a removal or a sync waits for an alarm of the target
 * account's Durable Object. Every query of this file lives in a function here.
 */

/**
 * Rule options with the detail level that the org caps allow between two accounts of the user, as
 * the sync applies them. An account that is not the user's leaves the options as they are.
 */
export async function cappedOptions(
  env: Env,
  userId: string,
  options: RuleOptions,
  fromAccount: string,
  toAccount: string,
): Promise<RuleOptions> {
  const { results } = await env.DB.prepare(
    "SELECT id, email, tenant_id AS tenantId FROM accounts WHERE user_id = ? AND id IN (?, ?)",
  )
    .bind(userId, fromAccount, toAccount)
    .all<{ id: string; email: string; tenantId: string | null }>();
  const source = results.find((row) => row.id === fromAccount);
  const target = results.find((row) => row.id === toAccount);
  if (!source || !target) return options;
  return {
    ...options,
    detailLevel: detailLevelFor(env, options.detailLevel, source, target).level,
  };
}

/** The target account of a rule, if the rule belongs to the user. */
export async function targetAccountOf(db: D1Database, ruleId: string, userId: string) {
  return db
    .prepare(
      `SELECT tc.account_id AS accountId FROM rules r
       JOIN calendars tc ON tc.id = r.target_calendar_id
       WHERE r.id = ? AND r.user_id = ?`,
    )
    .bind(ruleId, userId)
    .first<{ accountId: string }>();
}

/**
 * What a pause did with the copies that the rule wrote:
 * - "kept": they stay in the target calendar and keep showing;
 * - "removal_queued": the target account removes them in its next alarms;
 * - "removal_failed": the removal could not be queued, so they stay for now.
 */
export type CopiesOutcome = "kept" | "removal_queued" | "removal_failed";

export type RuleControlResult =
  | { found: false }
  | {
      found: true;
      ruleId: string;
      enabled: boolean;
      /** False if the rule had this state already. */
      changed: boolean;
      /** Only for a pause. */
      copies?: CopiesOutcome;
      /**
       * Only for a resume that changed the rule: whether the target account took the request. With
       * `throttleSync`, false also if the user asked for a sync less than a minute ago.
       */
      syncRequested?: boolean;
    };

/**
 * Turn a rule on or off, as the rules page and the API do it.
 *
 * A pause stops the rule. Without `removeCopies`, its copies stay in the target calendar, as a
 * pause on the rules page leaves them. With `removeCopies`, the target account removes them
 * through the queue that a deleted rule uses. The rule is off in D1 before the job is queued, so
 * the job reads the rule at its first attempt too: a resume before the removal keeps them. A rule
 * that was paused already only gets the removal, with a `rule_updated` row, as a parked rule does
 * in `src/editor.ts`.
 *
 * A resume turns the rule on and asks the target account for a sync. With `throttleSync`, the sync
 * request takes the user's one request of the minute (`claimSyncRequest`); if another request took
 * it, the resume still turns the rule on, and the cron syncs it. A resume ends the holds of an
 * offboarding on the rule, as every enable does (trigger `rule_holds_end`, migration 0019).
 *
 * Audit rows hold IDs and levels only. A change writes `rule_enabled` or `rule_paused` with the
 * level before and after; `cleanup` says whether a removal was queued (`"queued"`) or not
 * (`"none"`), which the activity page reads (`keptCopies` in `src/pages/next/describe.ts`).
 */
export async function setRuleEnabled(
  env: Env,
  user: Pick<CurrentUser, "id" | "orgId">,
  ruleId: string,
  enabled: boolean,
  {
    removeCopies = false,
    throttleSync = false,
  }: { removeCopies?: boolean; throttleSync?: boolean } = {},
): Promise<RuleControlResult> {
  // The level before and after, so that Activity sees a turn on that lets others see more.
  const rule = await env.DB.prepare(
    `SELECT r.options, sc.account_id AS fromAccount, tc.account_id AS toAccount,
            tc.remote_id AS remoteCalendarId
     FROM rules r
     JOIN calendars sc ON sc.id = r.source_calendar_id
     JOIN calendars tc ON tc.id = r.target_calendar_id
     WHERE r.id = ? AND r.user_id = ?`,
  )
    .bind(ruleId, user.id)
    .first<{
      options: string;
      fromAccount: string;
      toAccount: string;
      remoteCalendarId: string;
    }>();
  if (!rule) return { found: false };
  const value = enabled ? 1 : 0;
  const updated = await env.DB.prepare(
    "UPDATE rules SET enabled = ? WHERE id = ? AND user_id = ? AND enabled <> ?",
  )
    .bind(value, ruleId, user.id, value)
    .run();
  const changed = updated.meta.changes > 0;
  const pauseRemoves = !enabled && removeCopies;
  // The rule is off in D1 before the job is stored, so the job reads it at its first attempt.
  const queued = pauseRemoves
    ? await queueRemoval(env, ruleId, toTarget(rule), { ruleStored: true })
    : false;
  const copies: CopiesOutcome | undefined = enabled
    ? undefined
    : !pauseRemoves
      ? "kept"
      : queued
        ? "removal_queued"
        : "removal_failed";

  if (!changed) {
    if (pauseRemoves) {
      // The rule was off already: the level stays "off", and the row says that a removal ends
      // the copies that an earlier pause kept.
      await recordAudit(env.DB, {
        orgId: user.orgId,
        userId: user.id,
        accountId: rule.toAccount,
        ruleId,
        kind: "rule_updated",
        detail: {
          choice: "off",
          previousChoice: "off",
          cleanup: queued ? "queued" : "none",
          ...fromAccountDetail(rule.fromAccount),
        },
      });
    }
    return { found: true, ruleId, enabled, changed, ...(copies ? { copies } : {}) };
  }

  // With the org caps: the log names the level the copies get, never a wider one.
  const options = await cappedOptions(
    env,
    user.id,
    parseRuleOptions(rule.options),
    rule.fromAccount,
    rule.toAccount,
  );
  await recordAudit(env.DB, {
    orgId: user.orgId,
    userId: user.id,
    accountId: rule.toAccount,
    ruleId,
    kind: enabled ? "rule_enabled" : "rule_paused",
    detail: {
      ...levelAuditDetail(options, enabled),
      ...previousDetail({
        choice: levelAuditDetail(options, !enabled).choice,
        markPrivate: options.markPrivate,
      }),
      ...fromAccountDetail(rule.fromAccount),
      // "none": the copies keep showing (see `keptCopies` in `src/pages/next/describe.ts`).
      ...(enabled ? {} : pauseRemoves && queued ? { cleanup: "queued" } : { cleanup: "none" }),
      ...(pauseRemoves && !queued ? { cleanupFailed: true } : {}),
    },
  });
  if (!enabled) return { found: true, ruleId, enabled, changed, ...(copies ? { copies } : {}) };
  // Start the first run now instead of waiting for the next cron.
  const mayRequest = !throttleSync || (await claimSyncRequest(env.DB, user.id)).claimed;
  const syncRequested = mayRequest && (await requestAccountSync(env, rule.toAccount));
  return { found: true, ruleId, enabled, changed, syncRequested };
}

function toTarget(rule: { toAccount: string; remoteCalendarId: string }) {
  return { accountId: rule.toAccount, remoteCalendarId: rule.remoteCalendarId };
}

/**
 * Ask one account for a sync soon. False if its Durable Object refused the request: the stored
 * change stays, and the hourly full cycle of the cron syncs the account.
 */
async function requestAccountSync(env: Env, accountId: string): Promise<boolean> {
  try {
    await accountSync(env, accountId).requestSync(carrier());
    return true;
  } catch (error) {
    log.error("sync.request_failed", { accountId }, error);
    return false;
  }
}

/** At most this many accounts per sync request: each is one Durable Object call. */
export const MAX_SYNC_ACCOUNTS = 25;

/**
 * The accounts that a sync request of the user starts: the target account of one rule of the
 * user, or the target accounts of all enabled rules of the user. Null if the rule is not the
 * user's. At most `MAX_SYNC_ACCOUNTS`, in a fixed order; `truncated` says if more exist.
 */
export async function syncTargets(
  db: D1Database,
  userId: string,
  ruleId?: string,
): Promise<{ accountIds: string[]; truncated: boolean } | null> {
  if (ruleId !== undefined) {
    const target = await targetAccountOf(db, ruleId, userId);
    return target ? { accountIds: [target.accountId], truncated: false } : null;
  }
  const { results } = await db
    .prepare(
      `SELECT DISTINCT tc.account_id AS accountId FROM rules r
       JOIN calendars tc ON tc.id = r.target_calendar_id
       WHERE r.user_id = ? AND r.enabled = 1
       ORDER BY tc.account_id LIMIT ?`,
    )
    .bind(userId, MAX_SYNC_ACCOUNTS + 1)
    .all<{ accountId: string }>();
  return {
    accountIds: results.slice(0, MAX_SYNC_ACCOUNTS).map((row) => row.accountId),
    truncated: results.length > MAX_SYNC_ACCOUNTS,
  };
}

/**
 * Ask each account for a sync. A failed account does not skip the others. Returns the accounts
 * that took the request and those that refused it. The syncs run later, in the accounts' alarms.
 */
export async function requestAccountSyncs(
  env: Env,
  accountIds: readonly string[],
): Promise<{ requested: string[]; failed: string[] }> {
  const requested: string[] = [];
  const failed: string[] = [];
  for (const accountId of accountIds) {
    if (await requestAccountSync(env, accountId)) requested.push(accountId);
    else failed.push(accountId);
  }
  return { requested, failed };
}
