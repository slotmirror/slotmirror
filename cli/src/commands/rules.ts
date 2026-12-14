import { orDash, table, yesNo } from "../table.ts";
import { defineCommand, truncatedNote } from "./command.ts";
import { SYNC_REFUSALS } from "./write-support.ts";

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

export const rulesPause = defineCommand({
  name: "rules pause",
  summary: "Turn a rule off and remove its blocks, unless --keep-copies (writes)",
  positionals: ["rule-id"],
  options: {
    "keep-copies": {
      type: "boolean",
      description: "Leave the blocks in the target calendar; they no longer follow the source",
    },
  },
  refusals: SYNC_REFUSALS,
  call: (client, values, { positionals }) =>
    client.pauseRule(
      positionals[0] ?? "",
      values["keep-copies"] === true ? { keepCopies: true } : {},
    ),
  render: ({ ruleId, changed, copies }) => ({
    lines: [
      `Rule ${ruleId} ${changed ? "paused" : "was paused already"}.`,
      copies === "kept"
        ? "Its blocks stay in the target calendar."
        : copies === "removal_queued"
          ? "Its blocks are removed in the background."
          : "Its blocks could not be queued for removal. Check `slotmirror status`.",
    ],
    notes: [],
  }),
});

export const rulesResume = defineCommand({
  name: "rules resume",
  summary: "Turn a paused rule on again and ask for a sync (writes)",
  positionals: ["rule-id"],
  refusals: SYNC_REFUSALS,
  call: (client, _values, { positionals }) => client.resumeRule(positionals[0] ?? ""),
  render: ({ ruleId, changed, syncRequested }) => ({
    lines: [
      `Rule ${ruleId} ${changed ? "resumed" : "was running already"}.`,
      syncRequested ? "A sync is requested." : "No sync is requested.",
    ],
    notes: [],
  }),
});
