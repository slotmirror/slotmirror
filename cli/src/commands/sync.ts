import type { SlotmirrorClient } from "../client/index.ts";
import { defineCommand, string } from "./command.ts";
import { SYNC_REFUSALS } from "./write-support.ts";

type SyncBody = NonNullable<Parameters<SlotmirrorClient["triggerSync"]>[0]>;

export const sync = defineCommand({
  name: "sync",
  summary: "Ask for a sync soon, of one rule or of all rules that are on (writes)",
  options: {
    rule: {
      type: "string",
      value: "ID",
      description: "Sync only the target account of this rule. Default: all enabled rules",
    },
  },
  refusals: SYNC_REFUSALS,
  call: (client, values) => {
    const body: SyncBody = {};
    const ruleId = string(values["rule"]);
    if (ruleId !== undefined) body.ruleId = ruleId;
    return client.triggerSync(body);
  },
  render: ({ requested, failed, truncated }) => ({
    lines: [
      requested.length === 0
        ? "No sync requested: no enabled rule."
        : `Sync requested for ${requested.length} ${requested.length === 1 ? "account" : "accounts"}: ${requested.join(", ")}`,
      ...(failed.length === 0 ? [] : [`Not requested: ${failed.join(", ")}`]),
    ],
    notes: truncated ? ["The answer lists the first accounts only; more exist."] : [],
  }),
});
