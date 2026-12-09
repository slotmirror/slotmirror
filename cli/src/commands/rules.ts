import { orDash, table, yesNo } from "../table.ts";
import { defineCommand, truncatedNote } from "./command.ts";

export const rules = defineCommand({
  name: "rules",
  summary: "Sync rules: source, target, detail level, days ahead",
  call: (client) => client.listRules(),
  render: ({ rules: list, truncated }) => ({
    lines:
      list.length === 0
        ? ["No rules."]
        : table(
            ["ID", "SOURCE", "TARGET", "ENABLED", "DETAIL", "DAYS AHEAD"],
            list.map((rule) => [
              rule.id,
              `${rule.source.calendar} (${rule.source.accountId})`,
              `${rule.target.calendar} (${rule.target.accountId})`,
              yesNo(rule.enabled),
              orDash(rule.detailLevel),
              orDash(rule.daysAhead),
            ]),
          ),
    notes: truncatedNote(truncated, list.length, "rules"),
  }),
});
