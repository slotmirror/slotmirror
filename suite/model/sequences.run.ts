// The spy keeps the original method and calls it with its own `this`.
// oxlint-disable typescript/unbound-method
import { env } from "cloudflare:workers";
import fc from "fast-check";
import { afterEach, describe, it, vi } from "vitest";
import { FakeCalendar } from "../../src/providers/fake-calendar.ts";
import { ruleTagFor } from "../../src/sync/plan.ts";
import { LocalDriver } from "../drivers/local.ts";
import { entryInterval, evaluate, type Interval } from "../lib/coverage.ts";
import type { CalendarChange, CalendarSide, ControlAction } from "../lib/scenario.ts";
import { localMidnight } from "../lib/time.ts";

declare const __MODEL_RUNS__: string;
declare const __MODEL_SEED__: string;

/**
 * Random sequences against the real `AccountSync`. The scenarios of `v1/` are written by hand and
 * hold the orders that someone thought of. Here, fast-check picks the order: events come, change
 * and go in both calendars, time passes, a provider throttles or refuses a write, and an event
 * changes after a run has read the source and before it writes. In the end, the target must be
 * busy exactly where the source or its own events are busy.
 *
 * `pnpm suite:model` runs it. A failure prints the counterexample. `MODEL_SEED` and `MODEL_RUNS`
 * set the seed and the number of sequences.
 */
const SETTINGS = { seed: Number(__MODEL_SEED__), numRuns: Number(__MODEL_RUNS__) };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DAYS_AHEAD = 4;
/** The day on which `LocalDriver` starts every run. */
const FIRST_DAY = Date.UTC(2031, 1, 3);
/** After the last step, a change arrives through its own alarm, before the next cron tick. */
const PROMPT_SECONDS = 60;
/**
 * A refused write and a day that enters the window wait for the full cycle, which comes once an
 * hour, on the next cron tick. The frozen scenario `partial-batch-failure` allows the same time for one refused write. A
 * throttled call costs only its own wait.
 */
const CYCLE_SECONDS = 4200;
const TITLES: Record<CalendarSide, string> = { source: "Source secret", target: "Own event" };

interface ModelEvent {
  start: number;
  end: number;
  allDay: boolean;
  availability: "busy" | "tentative" | "free";
}

type Step =
  | { do: "put" | "put-during-run"; side: CalendarSide; key: string; event: ModelEvent }
  | { do: "remove" | "remove-during-run"; side: CalendarSide; key: string }
  | { do: "run"; seconds: number }
  | { do: "jump"; hours: number }
  | { do: "fault"; action: ControlAction };

const isoDate = (time: number) => new Date(time).toISOString().slice(0, 10);

const eventArb: fc.Arbitrary<ModelEvent> = fc
  .record({
    // Quarter hours from a day before the first window to two days after its end, often at an edge.
    start: fc.oneof(
      fc.integer({ min: -96, max: 6 * 96 }),
      fc.integer({ min: -4, max: 2 }),
      fc.integer({ min: DAYS_AHEAD * 96 - 4, max: DAYS_AHEAD * 96 + 2 }),
    ),
    quarters: fc.oneof(fc.integer({ min: 1, max: 8 }), fc.integer({ min: 1, max: 2 * 96 })),
    // Rare: with one all-day event, the check skips the first and the last day of the window.
    allDay: fc.constantFrom(false, false, false, false, true),
    availability: fc.constantFrom<ModelEvent["availability"][]>("busy", "tentative", "free"),
  })
  .map(({ start, quarters, allDay, availability }) => {
    const from = FIRST_DAY + start * 15 * MINUTE;
    const first = allDay ? Math.floor(from / DAY) * DAY : from;
    const length = allDay ? Math.ceil(quarters / 96) * DAY : quarters * 15 * MINUTE;
    return { start: first, end: first + length, allDay, availability };
  });

const side = fc.constantFrom<CalendarSide[]>("source", "source", "source", "target");
/** Few keys, so that a step often changes or removes an event of an earlier step. */
const key = fc.constantFrom("a", "b", "c");

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 7,
    arbitrary: fc.record({
      do: fc.constantFrom("put" as const, "put" as const, "put-during-run" as const),
      side,
      key,
      event: eventArb,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constantFrom("remove" as const, "remove-during-run" as const),
      side,
      key,
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant("run" as const),
      seconds: fc.constantFrom(0, 1, 5, 30, 300),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      do: fc.constant("jump" as const),
      hours: fc.integer({ min: 1, max: 30 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      do: fc.constant("fault" as const),
      action: fc.oneof(
        fc.record({
          action: fc.constant("throttle-reads" as const),
          calendar: fc.constantFrom<CalendarSide[]>("source", "target"),
          retryAfterSeconds: fc.constantFrom(5, 60, 900),
        }),
        // Only the target gets writes.
        fc.record({
          action: fc.constant("throttle-writes" as const),
          calendar: fc.constant("target" as const),
          retryAfterSeconds: fc.constantFrom(5, 60, 900),
        }),
        fc.record({
          action: fc.constant("fail-writes" as const),
          calendar: fc.constant("target" as const),
          status: fc.constantFrom(500, 503),
          actions: fc.integer({ min: 1, max: 2 }),
        }),
      ),
    }),
  },
);

const zone = fc.constantFrom("UTC", "Europe/Vienna", "America/New_York", "Asia/Kolkata");
const setupArb = fc.record({
  direction: fc.constantFrom("forward", "reverse"),
  zones: fc.record({ source: zone, target: zone }),
  buffer: fc.constantFrom(0, 30),
  secondRule: fc.boolean(),
});
type Setup = typeof setupArb extends fc.Arbitrary<infer T> ? T : never;

/**
 * A second rule from an empty calendar writes nothing, but the queue of an alarm then holds two
 * rules. A change during the first run must survive the rest of the queue. The queue runs the rules
 * by tag, so the second rule gets an ID that puts it last: a seed then gives the same order again.
 */
class ModelDriver extends LocalDriver {
  async addSecondRule(): Promise<void> {
    const last = "(SELECT * FROM rules ORDER BY rowid DESC LIMIT 1)";
    const first = await env.DB.prepare(`SELECT id FROM ${last}`).first<string>("id");
    if (first === null) throw new Error("the driver wrote no rule");
    const firstTag = await ruleTagFor(first);
    let suffix = 0;
    while ((await ruleTagFor(`${first}-${suffix}`)) < firstTag) suffix += 1;
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO calendars (id, account_id, remote_id, name, can_edit, is_source)
         SELECT c.id || '-empty', c.account_id, 'empty', 'Empty', 1, 1
         FROM ${last} r JOIN calendars c ON c.id = r.source_calendar_id`,
      ),
      env.DB.prepare(
        `INSERT INTO rules (id, user_id, source_calendar_id, target_calendar_id, options)
         SELECT ?, user_id, source_calendar_id || '-empty', target_calendar_id, options
         FROM ${last}`,
      ).bind(`${first}-${suffix}`),
    ]);
    await this.stub("target").requestSync();
    await this.waitForSync({ timeoutSeconds: PROMPT_SECONDS });
  }
}

/** The two calendars as the sequence left them, next to the calendars that `AccountSync` works on. */
class Model {
  readonly events: Record<CalendarSide, Map<string, ModelEvent>> = {
    source: new Map(),
    target: new Map(),
  };
  /** A change that waits for the next run. */
  private interrupt: (() => Promise<void>) | undefined;
  /** End of the window at the last look. A day that enters later waits for the next cycle. */
  private lastDay = 0;
  private allDay = false;
  /** The time that the faults and jumps so far may cost. */
  private delaySeconds = 0;

  constructor(
    private readonly driver: LocalDriver,
    private readonly setup: Setup,
  ) {
    const existingBlocks = FakeCalendar.prototype.existingBlocks;
    // A run reads the source first, and then the blocks of the target.
    const changeDuringRun = async () => {
      const interrupt = this.interrupt;
      this.interrupt = undefined;
      await interrupt?.();
    };
    vi.spyOn(FakeCalendar.prototype, "existingBlocks").mockImplementation(async function (
      this: FakeCalendar,
      ...args
    ) {
      const blocks = await existingBlocks.apply(this, args);
      await changeDuringRun();
      return blocks;
    });
  }

  async apply(step: Step): Promise<void> {
    switch (step.do) {
      case "put":
        return this.put(step.side, step.key, step.event);
      case "remove":
        return this.remove(step.side, step.key);
      case "put-during-run":
        this.interrupt = () => this.put(step.side, step.key, step.event);
        return;
      case "remove-during-run":
        this.interrupt = () => this.remove(step.side, step.key);
        return;
      case "run":
        await this.driver.waitForSync({ timeoutSeconds: step.seconds });
        return;
      case "jump":
        this.delaySeconds += CYCLE_SECONDS;
        return this.driver.advance(this.driver.now() + step.hours * HOUR);
      case "fault":
        this.delaySeconds +=
          "retryAfterSeconds" in step.action ? step.action.retryAfterSeconds : CYCLE_SECONDS;
        return this.driver.control(step.action);
    }
  }

  private async put(calendar: CalendarSide, name: string, event: ModelEvent): Promise<void> {
    const events = this.events[calendar];
    const change = events.has(name) ? "update" : "create";
    events.set(name, event);
    this.allDay ||= event.allDay;
    const at = (time: number) =>
      event.allDay
        ? { date: isoDate(time) }
        : { dateTime: new Date(time).toISOString().slice(0, 19), timeZone: "UTC" };
    const fields: CalendarChange["event"] = {
      start: at(event.start),
      end: at(event.end),
      title: TITLES[calendar],
      availability: event.availability,
    };
    await this.driver.write(calendar, { change, key: name, event: fields });
  }

  private async remove(calendar: CalendarSide, name: string): Promise<void> {
    if (!this.events[calendar].delete(name)) return;
    await this.driver.write(calendar, { change: "delete", key: name });
  }

  /** Let the sync come to rest, and return what is wrong then. */
  async faults(): Promise<string[]> {
    const early = await this.lateFaults();
    if (early.length > 0) return early;
    // A change that still waits for a run comes with the next full cycle at the latest.
    if (this.interrupt !== undefined) {
      const until = () => Promise.resolve(this.interrupt === undefined);
      const timeoutSeconds = this.delaySeconds + CYCLE_SECONDS;
      if (!(await this.driver.waitForSync({ until, timeoutSeconds }))) {
        return ["no run read the calendars"];
      }
      const late = await this.lateFaults();
      if (late.length > 0) return late;
    }
    // One more full cycle, which must not break a block.
    await this.driver.waitForSync({ timeoutSeconds: CYCLE_SECONDS });
    return this.check();
  }

  /** What is still wrong when each fault and each jump had its time. */
  private async lateFaults(): Promise<string[]> {
    const timeoutSeconds = this.delaySeconds + PROMPT_SECONDS;
    const until = async () => {
      this.lastDay = this.today() + DAYS_AHEAD * DAY;
      return (await this.check()).length === 0;
    };
    await this.driver.waitForSync({ until, timeoutSeconds });
    return (await this.check()).map((fault) => `after ${timeoutSeconds} s: ${fault}`);
  }

  private today(): number {
    return Math.floor(this.driver.now() / DAY) * DAY;
  }

  private busy(calendar: CalendarSide): Interval[] {
    const pad = calendar === "source" ? this.setup.buffer * MINUTE : 0;
    const { target } = this.setup.zones;
    return [...this.events[calendar].values()]
      .filter((event) => event.availability !== "free")
      .map(({ start, end, allDay }) =>
        allDay
          ? [localMidnight(isoDate(start), target), localMidnight(isoDate(end), target)]
          : [start - pad, end + pad],
      );
  }

  private async check(): Promise<string[]> {
    // A date starts and ends at another instant in each zone, so with all-day events the two
    // calendars disagree about the first and the last day of the window.
    const margin = this.allDay ? DAY : 0;
    const window: Interval = [this.today() + margin, this.lastDay - margin];
    const inWindow = ([start, end]: Interval) => end > window[0] && start < window[1];
    const busy = [...this.busy("source"), ...this.busy("target")]
      .filter(inWindow)
      .map(([start, end]): Interval => [Math.max(start, window[0]), Math.min(end, window[1])]);
    const entries = await this.driver.read("target");
    const result = evaluate(
      {
        window,
        busy,
        noDuplicates: false,
        forbidden: [TITLES.source],
        required: [],
        minEntries: 0,
        zone: this.setup.zones.target,
      },
      entries,
    );
    const text = (list: Interval[]) =>
      list.map((time) => time.map((at) => new Date(at).toISOString()).join(" to ")).join(", ");
    const own = entries.filter((entry) => entry.title === TITLES.target).length;
    const blocks = entries.filter(
      (entry) =>
        entry.title !== TITLES.target && inWindow(entryInterval(entry, this.setup.zones.target)),
    ).length;
    const wanted = this.busy("source").filter(inWindow).length;
    return [
      ...(result.missing.length > 0 ? [`free but must be busy: ${text(result.missing)}`] : []),
      ...(result.extra.length > 0 ? [`busy but must be free: ${text(result.extra)}`] : []),
      ...(result.leaks.length > 0 ? ["the title of a source event is in the target"] : []),
      ...(own === this.events.target.size ? [] : [`${own} own events of the target are left`]),
      ...(blocks > wanted ? [`${blocks} blocks for ${wanted} events`] : []),
    ];
  }
}

describe("AccountSync over random sequences", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("leaves the target busy exactly where it must be", { timeout: 900_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        setupArb,
        fc.array(stepArb, { minLength: 1, maxLength: 10 }),
        async (setup, steps) => {
          const driver = new ModelDriver();
          const { source, target } = setup.zones;
          await driver.prepare({
            direction: setup.direction,
            scenario: {
              id: "model",
              calendars: { source: { timeZone: source }, target: { timeZone: target } },
              rule: {
                daysAhead: DAYS_AHEAD,
                bufferBeforeMinutes: setup.buffer,
                bufferAfterMinutes: setup.buffer,
              },
            },
          });
          try {
            if (setup.secondRule) await driver.addSecondRule();
            const model = new Model(driver, setup);
            for (const step of steps) await model.apply(step);
            const faults = await model.faults();
            if (faults.length > 0) throw new Error(faults.join("; "));
          } finally {
            vi.restoreAllMocks();
            await driver.cleanup();
          }
        },
      ),
      SETTINGS,
    );
  });
});
