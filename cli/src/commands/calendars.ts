import { table, yesNo } from "../table.ts";
import { defineCommand, truncatedNote } from "./command.ts";

export const calendars = defineCommand({
  name: "calendars",
  summary: "Calendars of the accounts: default, source, writable",
  call: (client) => client.listCalendars(),
  render: ({ calendars: list, truncated }) => ({
    lines:
      list.length === 0
        ? ["No calendars."]
        : table(
            ["ID", "ACCOUNT", "NAME", "DEFAULT", "SOURCE", "WRITABLE"],
            list.map((calendar) => [
              calendar.id,
              calendar.accountId,
              calendar.name,
              yesNo(calendar.default),
              yesNo(calendar.source),
              yesNo(calendar.writable),
            ]),
          ),
    notes: truncatedNote(truncated, list.length, "calendars"),
  }),
});
