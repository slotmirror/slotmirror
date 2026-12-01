import { describe, expect, it } from "vitest";
import { MAX_TEXT_LENGTH, withoutLinks } from "../src/mcp-events";

// On Node, because workerd stops its clocks while code runs, so a time limit there cannot fail.
describe("withoutLinks on long titles", () => {
  // A fixed time limit depends on the machine and its load. So each shape runs at two sizes in the
  // same run, and the test compares the two times. A linear rule grows about as much
  // as the size (a ratio near GROWTH); a quadratic one grows as its square (a ratio near
  // GROWTH ** 2: the regex pipeline took 1.6 s for 10 000 characters of "slashes before a word").
  // Inputs end in a word: a rule anchored at the end of the text fails only then.
  // Times are CPU time of this thread, not wall-clock time. Wall-clock time also counts the time
  // the scheduler gives to other processes, and a long sample loses more of it than a short one.
  // Node before 23.9 has no threadCpuUsage; there the fallback counts the whole process, which
  // also holds the GC and compiler threads. CI runs 24.
  const cpuMs = () => {
    const { user, system } = process.threadCpuUsage?.() ?? process.cpuUsage();
    return (user + system) / 1000;
  };
  // Both sizes stay small, so that the text and its copies fit in the L2 cache of common CPUs. When
  // only the large size spills into a slower cache level, a linear rule costs more per character
  // there, and the ratio rises with the cache sizes of the machine, not with the rule. The large
  // size is still 12 times MAX_TEXT_LENGTH, the longest text that list_events cleans.
  const SMALL = 384;
  // A linear rule gives a ratio near 64, an n ** 1.5 rule 512, a quadratic rule 4096.
  const GROWTH = 64;
  // Measured on an M2 Pro at a load of about 46 and, with 40 copies of this file running, at a
  // load that rose to about 200: the shapes gave 35 to 84, and 7 to 9 for "white space around a
  // link", where the fixed cost per call outweighs the work per character. On GitHub runners, in
  // 11 runs on three CPU types, the shapes gave 35 to 120 with a median of 64, and 4 to 9 for
  // "white space around a link". The highest ratio did not follow the CPU type. With an extra
  // quadratic pass in withoutLinks, all 31 shapes failed, on the ratio (above 1000) or on the limit
  // for one call; that run used an earlier calibration of the same sizes. An extra n ** 1.5 pass is
  // caught only where it costs at least about 2.8 times the linear work: with such a pass, at a
  // load of about 370, 26 of 31 shapes failed the ratio, at 180 to 540. The other 5 passed: the
  // four separator shapes and "words joined by line breaks", whose linear work is the highest.
  const MAX_RATIO = 180;
  // One call on the large size. A linear rule took at most 15 ms. A slow rule fails after one call
  // instead of after all samples.
  const MAX_LARGE_CALL_MS = 500;
  // Each sample lasts at least this long, so that the timer resolution does not decide the ratio.
  const MIN_SAMPLE_MS = 5;
  const SAMPLES = 7;
  const builders: [string, (length: number) => string][] = [
    ["one long word", (n) => "a".repeat(n)],
    ["dotted labels", (n) => "a.".repeat(n / 2)],
    ["dotted labels before a path", (n) => `${"a.".repeat(n / 2)}com/x`],
    ["hyphenated labels", (n) => "a-".repeat(n / 2)],
    ["dotted labels with slashes", (n) => "a.b/".repeat(n / 4)],
    ["a run of dots before a word", (n) => `x ${".".repeat(n)}y`],
    ["runs of dots inside a word", (n) => `a${"...b".repeat(n / 4)}/x`],
    ["a long link", (n) => `https://${"a".repeat(n)}`],
    ["a long scheme", (n) => `${"a".repeat(n)}:x`],
    ["many schemes", (n) => `${"tel:".repeat(n / 4)}1`],
    ["slashes before a word", (n) => `x ${"//a ".repeat(n / 4)}y`],
    ["links before a word", (n) => `x ${"https://a ".repeat(n / 10)}y`],
    ["hosts with paths before a word", (n) => `${"a.bc/d ".repeat(n / 7)}y`],
    ["separators before a link", (n) => `x${" -".repeat(n / 2)} https://example.com/x`],
    ["separators before a link and a word", (n) => `x${" -".repeat(n / 2)} https://a.b/c y`],
    ["separators without a link", (n) => `x${" -".repeat(n / 2)}y`],
    ["a link and separators", (n) => `https://example.com/x x${" -".repeat(n / 2)}y`],
    ["white space around a link", (n) => `x${" ".repeat(n)}https://example.com/x${" ".repeat(n)}y`],
    ["many links", (n) => "https://a.b/c ".repeat(Math.ceil(n / 14))],
    ["links with stray brackets", (n) => `x${" https://a)".repeat(n / 11)}`],
    ["open brackets", (n) => "[a](".repeat(n / 4)],
    ["query marks", (n) => `${"?a".repeat(n / 2)}=`],
    ["closing brackets after a link", (n) => `x https://a${")".repeat(n)}`],
    ["brackets around links", (n) => `${"(".repeat(n / 2)}https://a https://b${")".repeat(n / 2)}`],
    ["words joined by line breaks", (n) => "a\n".repeat(n / 2)],
    ["a link split by line breaks", (n) => `${"https:\n//a\n".repeat(n / 11)}y`],
    ["Meet codes after a Meet link", (n) => `meet.google.com ${"abc-defg-hij ".repeat(n / 13)}`],
    ["percent-encoded bytes", (n) => "%41".repeat(Math.ceil(n / 3))],
    ["invalid percent-encoded bytes", (n) => "%E3".repeat(Math.ceil(n / 3))],
    ["digits and dots", (n) => "1.1.1.".repeat(Math.ceil(n / 6))],
  ];

  // The ratio of the time per call on the large size to the time per call on the small size. Each
  // size makes as many calls per sample as it needs to last MIN_SAMPLE_MS, so that samples of both
  // sizes last about equally long. The minimum of several samples drops the time that a load spike
  // adds; with samples of equal length, a spike is as likely to hit either size. The sizes
  // alternate, so that a slow phase of the machine hits both.
  const growth = (build: (length: number) => string) => {
    const small = build(SMALL);
    const large = build(SMALL * GROWTH);
    const time = (text: string, calls: number) => {
      const started = cpuMs();
      for (let call = 0; call < calls; call++) withoutLinks(text, Number.POSITIVE_INFINITY);
      return cpuMs() - started;
    };
    // The first call also warms up, so that compilation of the code is not in a sample.
    // A second slow call rules out a one-time cost on the first one.
    const first = time(large, 1);
    if (first >= MAX_LARGE_CALL_MS) {
      const second = time(large, 1);
      if (second >= MAX_LARGE_CALL_MS) {
        return { largeCall: Math.min(first, second), ratio: Number.POSITIVE_INFINITY };
      }
    }
    const callsPerSample = (text: string) => {
      let calls = 1;
      while (time(text, calls) < MIN_SAMPLE_MS && calls < 1 << 20) calls *= 2;
      return calls;
    };
    const largeCalls = callsPerSample(large);
    const smallCalls = callsPerSample(small);
    let fast = Number.POSITIVE_INFINITY;
    let slow = Number.POSITIVE_INFINITY;
    for (let sample = 0; sample < SAMPLES; sample++) {
      fast = Math.min(fast, time(small, smallCalls));
      slow = Math.min(slow, time(large, largeCalls));
    }
    expect(fast).toBeGreaterThan(0);
    const largeCall = slow / largeCalls;
    return { largeCall, ratio: largeCall / (fast / smallCalls) };
  };

  for (const [label, build] of builders) {
    it(`cleans ${label} in linear time`, () => {
      const { largeCall, ratio } = growth(build);
      expect(largeCall).toBeLessThan(MAX_LARGE_CALL_MS);
      expect(ratio).toBeLessThan(MAX_RATIO);
    });
    // The cut to MAX_TEXT_LENGTH bounds the time, so a ratio cannot show growth with it. A generous
    // ceiling still catches a hang on the default path.
    it(`cleans ${label} with the cut in under a second`, () => {
      const text = build(SMALL * GROWTH);
      const started = cpuMs();
      withoutLinks(text);
      expect(cpuMs() - started).toBeLessThan(1000);
    });
  }

  // The shape that took 2 s when each closing bracket rebuilt the text before it.
  it("appends many closing brackets after a link in linear time", () => {
    const input = (brackets: number) => `x https://a${")".repeat(brackets)}`;
    expect(withoutLinks(input(200_000), Number.POSITIVE_INFINITY)).toBe(`x${")".repeat(200_000)}`);
    const { largeCall, ratio } = growth((n) => input(n));
    expect(largeCall).toBeLessThan(MAX_LARGE_CALL_MS);
    expect(ratio).toBeLessThan(MAX_RATIO);
  });

  it("cuts a long text and the word at the cut, whose link part may lie after the cut", () => {
    // The cut leaves "SECRE" of a word that only the host after the cut marks as a link.
    const text = `${"word ".repeat(MAX_TEXT_LENGTH / 5 - 1)}SECRET-123@zoom.us/j/1`;
    const cleaned = withoutLinks(text) ?? "";
    expect(cleaned.endsWith("word word…")).toBe(true);
    expect(cleaned).not.toMatch(/SECRE|zoom/);
    expect(withoutLinks("x".repeat(MAX_TEXT_LENGTH))).toBe("x".repeat(MAX_TEXT_LENGTH));
    expect(withoutLinks("x".repeat(MAX_TEXT_LENGTH + 1))).toBeNull();
  });

  // The cut word can be the end of a link that line breaks split, so its whole group goes.
  const tail = "SECRET-123\n@zoom.us/j/1";
  for (const [label, cutAt] of [
    ["inside the host", tail.indexOf("@zoom") + 3],
    ["right after the line break", tail.indexOf("\n") + 1],
    ["right before the line break", tail.indexOf("\n")],
  ] as const) {
    it(`drops the words that line breaks join to the cut, with the cut ${label}`, () => {
      const filler = "word ".repeat(Math.ceil(MAX_TEXT_LENGTH / 5));
      const text = filler.slice(0, MAX_TEXT_LENGTH - cutAt) + tail;
      expect(text.slice(MAX_TEXT_LENGTH - cutAt, MAX_TEXT_LENGTH)).toBe(tail.slice(0, cutAt));
      const cleaned = withoutLinks(text) ?? "";
      expect(cleaned).toMatch(/word…$/);
      expect(cleaned).not.toMatch(/SECRE|zoom/);
    });
  }
});
