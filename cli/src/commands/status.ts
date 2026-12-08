import { orDash, table, yesNo } from "../table.ts";
import { defineCommand, truncatedNote } from "./command.ts";

export const status = defineCommand({
  name: "status",
  summary: "For each rule: state of the last run, its changes, its blocks",
  call: (client) => client.getSyncStatus(),
  render: ({ rules: list, truncated }) => ({
    lines:
      list.length === 0
        ? ["No rules."]
        : table(
            ["RULE", "STATE", "ENABLED", "LAST RUN", "CHANGES", "BLOCKS", "CODE"],
            list.map((rule) => [
              rule.ruleId,
              rule.state,
              yesNo(rule.enabled),
              orDash(rule.at),
              rule.changes
                ? `+${rule.changes.create} ~${rule.changes.update} -${rule.changes.delete}`
                : "-",
              rule.blocks === null ? "-" : `${rule.blocksExact ? "" : "~"}${rule.blocks}`,
              orDash(rule.code),
            ]),
          ),
    notes: truncatedNote(truncated, list.length, "rules"),
  }),
});
