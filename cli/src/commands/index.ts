import { accounts } from "./accounts.ts";
import { calendars } from "./calendars.ts";
import type { Command } from "./command.ts";
import { events } from "./events.ts";
import { freeBusy, freeTime } from "./free-busy.ts";
import { rules } from "./rules.ts";
import { status } from "./status.ts";

export type { Command, Outcome, Output } from "./command.ts";

/** The commands in the order of the help text. */
export const COMMANDS: readonly Command[] = [
  accounts,
  calendars,
  rules,
  status,
  events,
  freeBusy,
  freeTime,
];
