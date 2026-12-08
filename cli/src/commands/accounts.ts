import { table } from "../table.ts";
import { defineCommand, truncatedNote } from "./command.ts";

export const accounts = defineCommand({
  name: "accounts",
  summary: "Connected accounts, and whether one needs reconnecting",
  call: (client) => client.listAccounts(),
  render: ({ accounts: list, truncated }) => ({
    lines:
      list.length === 0
        ? ["No accounts."]
        : table(
            ["ID", "PROVIDER", "EMAIL", "NAME", "CALENDARS", "STATE"],
            list.map((account) => [
              account.id,
              account.provider,
              account.email,
              account.name,
              String(account.calendars),
              account.needsReconnect ? "reconnect" : "ok",
            ]),
          ),
    notes: truncatedNote(truncated, list.length, "accounts"),
  }),
});
