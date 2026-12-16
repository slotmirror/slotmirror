import * as z from "zod/mini";
import { claimSyncRequest } from "./api-tokens";
import type { CallError, SyncControlProblem } from "./api/errors";
import type { PauseRuleAnswer, ResumeRuleAnswer, SyncRequestAnswer } from "./read-model";
import { requestAccountSyncs, setRuleEnabled, syncTargets } from "./rule-control";
import type { CurrentUser } from "./users";

/**
 * The tools that change the sync: `trigger_sync`, `pause_rule` and `resume_rule`. They exist only
 * with MCP_SYNC_WRITE_ENABLED=1 and for a credential with `sync:write`. Each handler checks its
 * arguments before any query, then calls the function that the rules page calls too
 * (`src/rule-control.ts`). No handler calls a provider: a sync or a removal runs later, in an
 * alarm of the target account's Durable Object.
 */

/** Rule IDs are UUIDs; the bound only keeps a wrong argument out of the query. */
const MAX_RULE_ID_LENGTH = 64;
const ruleId = z.string().check(z.minLength(1), z.maxLength(MAX_RULE_ID_LENGTH));

export const triggerSyncInput = z.strictObject({ ruleId: z.optional(ruleId) });
export const pauseRuleInput = z.strictObject({
  ruleId,
  keepCopies: z.optional(z.boolean()),
});
export const resumeRuleInput = z.strictObject({ ruleId });

const RULE_ID_DESCRIPTION = "The ID of one of the user's rules, as list_rules names it.";

/**
 * The `inputSchema` of each tool, written out for the same reason as the output schemas: no
 * `z.toJSONSchema` in the Worker. A test fails if they and the `zod/mini` inputs differ.
 */
export const TRIGGER_SYNC_INPUT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: {
    ruleId: {
      type: "string",
      minLength: 1,
      maxLength: MAX_RULE_ID_LENGTH,
      description:
        "Sync only the target account of this rule. Default: the target accounts of all enabled rules.",
    },
  },
  additionalProperties: false,
} as const;

export const PAUSE_RULE_INPUT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: {
    ruleId: {
      type: "string",
      minLength: 1,
      maxLength: MAX_RULE_ID_LENGTH,
      description: RULE_ID_DESCRIPTION,
    },
    keepCopies: {
      type: "boolean",
      description:
        "false (default): remove the blocks that this rule wrote into its target calendar. true: leave them there; they keep showing as busy, but no longer follow changes in the source.",
    },
  },
  required: ["ruleId"],
  additionalProperties: false,
} as const;

export const RESUME_RULE_INPUT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  properties: {
    ruleId: {
      type: "string",
      minLength: 1,
      maxLength: MAX_RULE_ID_LENGTH,
      description: RULE_ID_DESCRIPTION,
    },
  },
  required: ["ruleId"],
  additionalProperties: false,
} as const;

type Outcome<T> = { data: T } | { error: CallError };

/** Parse the arguments of a tool, or name the problem. Arguments may be missing: `{}`. */
function parse<T>(
  schema: z.ZodMiniType<T>,
  raw: unknown,
  problem: SyncControlProblem,
): { ok: T } | { problem: SyncControlProblem } {
  const parsed = schema.safeParse(raw ?? {});
  return parsed.success ? { ok: parsed.data } : { problem };
}

export function parseTriggerSyncInput(raw: unknown) {
  return parse(triggerSyncInput, raw, "syncArguments");
}

export function parsePauseRuleInput(raw: unknown) {
  return parse(pauseRuleInput, raw, "pauseArguments");
}

export function parseResumeRuleInput(raw: unknown) {
  return parse(resumeRuleInput, raw, "resumeArguments");
}

/**
 * Ask the target accounts of the user's rules for a sync, at most once a minute per user. An
 * unknown or foreign rule costs no request of the minute. A user without enabled rules starts
 * nothing and also keeps the minute.
 */
export async function triggerSync(
  env: Env,
  user: CurrentUser,
  input: z.infer<typeof triggerSyncInput>,
): Promise<Outcome<SyncRequestAnswer>> {
  const targets = await syncTargets(env.DB, user.id, input.ruleId);
  if (!targets) return { error: { code: "not_found" } };
  if (targets.accountIds.length === 0) {
    return { data: { requested: [], failed: [], truncated: false } };
  }
  const claim = await claimSyncRequest(env.DB, user.id);
  if (!claim.claimed) {
    return {
      error: { code: "limit", limit: "sync", retryAfterSeconds: claim.retryAfterSeconds },
    };
  }
  const { requested, failed } = await requestAccountSyncs(env, targets.accountIds);
  return { data: { requested, failed, truncated: targets.truncated } };
}

/** Pause a rule of the user. Its copies go unless `keepCopies` is true. */
export async function pauseRule(
  env: Env,
  user: CurrentUser,
  input: z.infer<typeof pauseRuleInput>,
): Promise<Outcome<PauseRuleAnswer>> {
  const result = await setRuleEnabled(env, user, input.ruleId, false, {
    removeCopies: input.keepCopies !== true,
  });
  if (!result.found) return { error: { code: "not_found" } };
  return {
    data: {
      ruleId: result.ruleId,
      enabled: false,
      changed: result.changed,
      copies: result.copies ?? "kept",
    },
  };
}

/** Resume a paused rule of the user, and ask its target account for a sync. */
export async function resumeRule(
  env: Env,
  user: CurrentUser,
  input: z.infer<typeof resumeRuleInput>,
): Promise<Outcome<ResumeRuleAnswer>> {
  const result = await setRuleEnabled(env, user, input.ruleId, true, { throttleSync: true });
  if (!result.found) return { error: { code: "not_found" } };
  return {
    data: {
      ruleId: result.ruleId,
      enabled: true,
      changed: result.changed,
      syncRequested: result.syncRequested ?? false,
    },
  };
}
