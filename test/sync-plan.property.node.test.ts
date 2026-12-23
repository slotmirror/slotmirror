import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ruleOptionsSchema } from "../src/config.ts";
import { blocksAtEdge, desiredBlocks, markerFor, planSync } from "../src/sync/plan.ts";
import { edgeReadWindow, readWindow, syncWindow, targetReadWindow } from "../src/sync/rules.ts";
import type { DesiredBlock, ExistingBlock, SourceEvent, SyncPlan } from "../src/sync/types.ts";

// Warn-mode pilot: run by `pnpm test:property`, not by `pnpm test`. A failure prints the seed and
// the path; pass both to `fc.assert` as `seed` and `path` to replay the counterexample.
const SETTINGS = { seed: 20261223, numRuns: 2_000 };
const RULE = "rule-1";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The days around it hold both edges of a sync window of a few days. */
const BASE = Date.UTC(2026, 9, 27);

type Window = { start: Date; end: Date };
type Times = { start: string; end: string; allDay: boolean };

/** True if a calendar `offset` hours east of UTC returns the event: it filters dates by its day. */
function inRead(times: Times, window: Window, offset: number): boolean {
  const shift = times.allDay ? offset * HOUR : 0;
  return (
    Date.parse(times.start) - shift < window.end.getTime() &&
    Date.parse(times.end) - shift > window.start.getTime()
  );
}

/** A target calendar that keeps the blocks of the rule as written. */
class Target {
  private readonly blocks = new Map<string, DesiredBlock>();
  private next = 0;
  constructor(private readonly offset: number) {}

  read(window: Window): ExistingBlock[] {
    return [...this.blocks]
      .filter(([, block]) => inRead(block, window, this.offset))
      .map(([targetId, block]) => ({ ...block, targetId, ruleTag: "tag", status: "blocked" }));
  }

  apply(plan: SyncPlan): void {
    for (const action of plan.actions) {
      if (action.kind === "create") this.add(action.block);
      else if (action.kind === "update") this.blocks.set(action.targetId, action.block);
      else this.blocks.delete(action.targetId);
    }
  }

  all(): DesiredBlock[] {
    return [...this.blocks.values()];
  }

  /** A second copy of a block, as a crash between the write and the bookkeeping leaves it. */
  duplicate(index: number): void {
    const block = this.all()[index % Math.max(1, this.blocks.size)];
    if (block) this.add(block);
  }

  private add(block: DesiredBlock): void {
    this.blocks.set(`t${this.next++}`, block);
  }
}

interface Rule {
  daysAhead: number;
  bufferBefore: number;
  bufferAfter: number;
}

const optionsOf = (rule: Rule) =>
  ruleOptionsSchema.parse({ ...rule, detailLevel: "title_location" });

/** One run of the rule, with the reads that `AccountSync` makes. */
async function run(
  target: Target,
  events: SourceEvent[],
  sourceOffset: number,
  rule: Rule,
  now: number,
) {
  const options = optionsOf(rule);
  const sync = syncWindow(options, new Date(now));
  const read = readWindow(sync, options);
  const seen = events.filter((event) => inRead(event, read ?? sync, sourceOffset));
  const desired = await desiredBlocks(RULE, seen, options);
  const targetRead = targetReadWindow(sync);
  const existing = target.read(targetRead);
  const edge = blocksAtEdge(desired, existing, sync).length > 0 ? edgeReadWindow(sync) : undefined;
  const atEdge = edge ? events.filter((event) => inRead(event, edge, sourceOffset)) : [];
  const markers = await Promise.all(atEdge.map((event) => markerFor(RULE, event.occurrenceKey)));
  const plan = planSync(desired, existing, {
    sync,
    target: targetRead,
    read,
    edge: edge && { window: edge, markers: new Set(markers) },
  });
  target.apply(plan);
  return { plan, sync, read: read ?? sync, targetRead, desired };
}

const isoDate = (time: number) => new Date(time).toISOString().slice(0, 10);

/** Few keys, so that a step often changes, moves or removes an event of an earlier step. */
const eventArb: fc.Arbitrary<SourceEvent> = fc
  .record({
    key: fc.integer({ min: 0, max: 5 }),
    // Quarter hours from two days before the first window to after its end, often near midnight.
    start: fc.oneof(
      fc.integer({ min: -2 * 96, max: 8 * 96 }),
      fc
        .tuple(fc.integer({ min: -1, max: 6 }), fc.integer({ min: -8, max: 4 }))
        .map(([day, quarters]) => day * 96 + quarters),
    ),
    quarters: fc.oneof(fc.integer({ min: 1, max: 8 }), fc.integer({ min: 1, max: 3 * 96 })),
    toMidnight: fc.boolean(),
    allDay: fc.boolean(),
    showAs: fc.constantFrom("busy" as const, "tentative" as const),
    location: fc.constantFrom("Room 1", "Room 2"),
  })
  .map(({ key, start, quarters, toMidnight, allDay, showAs, location }) => {
    const from = BASE + start * 15 * MINUTE;
    const end = from + quarters * 15 * MINUTE;
    const to = toMidnight ? Math.ceil(end / DAY) * DAY : end;
    return {
      occurrenceKey: `event:${key}`,
      start: allDay ? isoDate(from) : new Date(from).toISOString(),
      end: allDay ? isoDate(Math.max(to, from + DAY)) : new Date(to).toISOString(),
      allDay,
      showAs,
      isPrivate: false,
      declined: false,
      categories: [],
      subject: "Meeting",
      location,
      body: "",
      isMirror: false,
    };
  });

const ruleArb: fc.Arbitrary<Rule> = fc.record({
  daysAhead: fc.integer({ min: 1, max: 5 }),
  bufferBefore: fc.constantFrom(0, 0, 15, 120),
  bufferAfter: fc.constantFrom(0, 0, 15, 120),
});

/** What happens before a run: time passes, events come, change and go, a run crashed. */
const stepsArb = fc.array(
  fc.record({
    hours: fc.integer({ min: 0, max: 30 }),
    changed: fc.array(eventArb, { maxLength: 4 }),
    removed: fc.array(fc.integer({ min: 0, max: 5 }), { maxLength: 2 }),
    rule: ruleArb,
    crashed: fc.option(fc.nat({ max: 5 }), { nil: null }),
  }),
  { minLength: 1, maxLength: 5 },
);
const offsetArb = fc.constantFrom(-10, -8, 0, 1, 14);

interface State {
  target: Target;
  /** The blocks before the run. */
  before: DesiredBlock[];
  events: SourceEvent[];
  rule: Rule;
  result: Awaited<ReturnType<typeof run>>;
  runAgain: () => ReturnType<typeof run>;
}

/** Take the steps on one target, and check it after the run of each step. */
function everyRun(check: (state: State) => Promise<void> | void) {
  return fc.asyncProperty(stepsArb, offsetArb, offsetArb, async (steps, source, targetOffset) => {
    const target = new Target(targetOffset);
    const calendar = new Map<string, SourceEvent>();
    let now = BASE;
    for (const { hours, changed, removed, rule, crashed } of steps) {
      now += hours * HOUR;
      for (const event of changed) calendar.set(event.occurrenceKey, event);
      for (const key of removed) calendar.delete(`event:${key}`);
      if (crashed !== null) target.duplicate(crashed);
      const before = target.all();
      const events = [...calendar.values()];
      const runAgain = () => run(target, events, source, rule, now);
      const result = await runAgain();
      await check({ target, before, events, rule, result, runAgain });
    }
  });
}

describe("planSync over a series of runs", () => {
  it("changes nothing in a second run", async () => {
    await fc.assert(
      everyRun(async ({ runAgain }) => {
        expect((await runAgain()).plan.actions).toEqual([]);
      }),
      SETTINGS,
    );
  });

  it("leaves exactly the wanted blocks in the sync window", async () => {
    const shown = ({ marker, start, end, contentHash }: DesiredBlock | ExistingBlock) =>
      [marker, start, end, contentHash].join(" ");
    await fc.assert(
      everyRun(({ target, result: { sync, targetRead, desired } }) => {
        const inside = (block: Times) => inRead(block, sync, 0);
        const found = target.read(targetRead).filter(inside);
        expect(found.map(shown).sort()).toEqual(desired.filter(inside).map(shown).sort());
      }),
      SETTINGS,
    );
  });

  it("creates no timed block outside the sync window", async () => {
    await fc.assert(
      everyRun(({ result: { plan, sync } }) => {
        const created = plan.actions.flatMap((item) => (item.kind === "create" ? item.block : []));
        const outside = created.filter((block) => !block.allDay && !inRead(block, sync, 0));
        expect(outside).toEqual([]);
      }),
      SETTINGS,
    );
  });

  it("leaves no old block behind when an event moves within reach", async () => {
    await fc.assert(
      everyRun(({ target, result: { sync, read, desired } }) => {
        const written = desired.filter((block) => inRead(block, sync, 0));
        const wanted = new Set(written.map((block) => block.marker));
        // No later run reaches a block that ends when the window starts, so this run must.
        const reached = target
          .all()
          .filter((block) => inRead(block, read, 0) || Date.parse(block.end) === +sync.start)
          .map((block) => block.marker)
          .filter((marker) => wanted.has(marker));
        expect(reached).toHaveLength(new Set(reached).size);
      }),
      SETTINGS,
    );
  });

  it("keeps every block that is right for an event of the calendar", async () => {
    const shown = ({ marker, start, end }: DesiredBlock) => [marker, start, end].join(" ");
    await fc.assert(
      everyRun(async ({ target, before, events, rule }) => {
        const right = new Set((await desiredBlocks(RULE, events, optionsOf(rule))).map(shown));
        const kept = new Set(before.map(shown).filter((block) => right.has(block)));
        const after = new Set(target.all().map(shown));
        expect([...kept].filter((block) => !after.has(block))).toEqual([]);
      }),
      SETTINGS,
    );
  });
});
