import { accounts } from "./accounts.ts";
import { calendars } from "./calendars.ts";
import type { Command } from "./command.ts";
import { eventsCreate, eventsDelete, eventsUpdate } from "./event-writes.ts";
import { events } from "./events.ts";
import { freeBusy, freeTime } from "./free-busy.ts";
import { rules, rulesPause, rulesResume } from "./rules.ts";
import { status } from "./status.ts";
import { sync } from "./sync.ts";

export { UsageError, type Command, type Outcome, type Output } from "./command.ts";

/** The commands in the order of the help text. */
export const COMMANDS: readonly Command[] = [
  accounts,
  calendars,
  rules,
  status,
  events,
  freeBusy,
  freeTime,
  sync,
  rulesPause,
  rulesResume,
  eventsCreate,
  eventsUpdate,
  eventsDelete,
];
