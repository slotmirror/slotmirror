import { reserveToolCall, settleToolCall } from "../api-tokens";
import { countingRows } from "../d1-rows";
import { log } from "../telemetry";
import type { CurrentUser } from "../users";
import type { CallError } from "./errors";
import type { Operation } from "./operations";

/** Rows that the token check and the reservation read, about, charged to every call. */
const CHECK_ROWS = 8;

/**
 * Run one operation for a user whom the route admitted, with the limits of every API: MCP and REST
 * count the same calls and rows. The arguments are checked first, so a refused call costs no call
 * of the daily limit. A call that passes reserves its rows, reads through a counting database, and
 * settles the reservation to the rows it read, also if it fails.
 */
export async function invokeOperation(
  env: Env,
  user: CurrentUser,
  operation: Operation,
  args: unknown,
): Promise<{ data: object } | { error: CallError }> {
  const prepared = operation.prepare(args);
  if ("problem" in prepared) {
    return { error: { code: "invalid_arguments", problem: prepared.problem } };
  }
  const reserved = await reserveToolCall(env.DB, user.id);
  if (reserved.outcome !== "ok") return { error: { code: "limit", limit: reserved.outcome } };
  const counted = countingRows(env.DB);
  try {
    const outcome = await prepared.run({ ...env, DB: counted.db }, user);
    if ("problem" in outcome) {
      return { error: { code: "invalid_arguments", problem: outcome.problem } };
    }
    return outcome;
  } catch (error) {
    log.error("api.operation_failed", { operation: operation.name }, error);
    return { error: { code: "failed" } };
  } finally {
    // A failed count must not cost the user an answer that is ready.
    const rows = counted.rows() + CHECK_ROWS;
    await settleToolCall(env.DB, user.id, reserved.day, rows).catch((error: unknown) => {
      log.error("api.usage_count_failed", {}, error);
    });
  }
}
