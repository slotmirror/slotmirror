import { describe, expect, it } from "vitest";
import {
  classify,
  escapeCommandData,
  findingsFromPnpmOutdated,
  attempt,
  isBehind,
  lineOf,
  majorOf,
  newestNodeMajor,
  nodeVersionsIn,
  parseAllowlist,
  pickTarget,
  pnpmVersionOf,
  problemLine,
  readAllowlist,
  releaseAgeMinutes,
  summaryMarkdown,
  warningLines,
  withTarget,
  type Finding,
} from "../scripts/outdated-report-lib.mjs";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-02T12:00:00Z");
const COOLDOWN = 4320;

function dependency(overrides: Partial<Finding>): Finding {
  return { kind: "dependency", name: "left-pad", current: "1.0.0", latest: "2.0.0", ...overrides };
}

function statusOf(
  finding: Finding,
  allowlist: Array<{ package: string; reason: string; review: string }> = [],
) {
  return classify([finding], { now: NOW, cooldownMinutes: COOLDOWN, allowlist })[0]!.status;
}

describe("version parsing", () => {
  it("reads the major of the formats that tools print", () => {
    expect(majorOf("10.32.1")).toBe(10);
    expect(majorOf("v24")).toBe(24);
    expect(majorOf("24.x")).toBe(24);
    expect(majorOf("lts/*")).toBeNaN();
  });

  it("reads the pnpm version from packageManager and ignores a hash", () => {
    expect(pnpmVersionOf("pnpm@10.32.1")).toBe("10.32.1");
    expect(pnpmVersionOf("pnpm@12.0.0+sha512.abc")).toBe("12.0.0");
    expect(pnpmVersionOf("yarn@4.0.0")).toBeNull();
    expect(pnpmVersionOf(undefined)).toBeNull();
  });

  it("keeps the prerelease of a pnpm version so that its major still compares", () => {
    expect(pnpmVersionOf("pnpm@11.0.0-rc.1")).toBe("11.0.0-rc.1");
    expect(pnpmVersionOf("pnpm@11.0.0-rc.1+sha512.abc")).toBe("11.0.0-rc.1");
  });

  it("treats the minor as the breaking line below major 1", () => {
    expect(lineOf("0.5.2")).toEqual({ major: 0, minor: 5 });
    expect(lineOf("4.6.7")).toEqual({ major: 4, minor: 0 });
    expect(isBehind("0.4.9", "0.5.0")).toBe(true);
    expect(isBehind("0.5.1", "0.5.9")).toBe(false);
    expect(isBehind("0.9.0", "1.0.0")).toBe(true);
    expect(isBehind("4.1.0", "4.9.0")).toBe(false);
    expect(isBehind("lts/*", "26")).toBe(false);
  });

  it("reads the cooldown from the workspace file", () => {
    expect(releaseAgeMinutes("packages:\n  - .\n\nminimumReleaseAge: 4320\n")).toBe(4320);
    expect(releaseAgeMinutes("# minimumReleaseAge: 10\n")).toBeNull();
  });

  it("finds node-version entries with their line, in a step list or a matrix", () => {
    const text = [
      "steps:",
      "  - uses: actions/setup-node@abc # v7",
      "    with:",
      "      node-version: 24",
      "      node-version: '22.x' # old",
      "  - node-version: ${{ matrix.node }}",
    ].join("\n");
    expect(nodeVersionsIn(text)).toEqual([
      { version: "24", line: 4 },
      { version: "22.x", line: 5 },
      { version: "${{ matrix.node }}", line: 6 },
    ]);
  });

  it("reads quoted, dotted and inline-list node versions", () => {
    const text = [
      "node-version: 26",
      "node-version: 26.x",
      "node-version: '26'",
      'node-version: "26.1.0"',
      "node-version: [22, '24']",
    ].join("\n");
    expect(nodeVersionsIn(text).map((entry) => entry.version)).toEqual([
      "26",
      "26.x",
      "26",
      "26.1.0",
      "22",
      "24",
    ]);
  });

  it("keeps a value that is not a plain version as raw text", () => {
    const text = ["node-version: lts/*", "node-version: |", "node-version: [${{ a }}, 22]"].join(
      "\n",
    );
    expect(nodeVersionsIn(text).map((entry) => entry.version)).toEqual([
      "lts/*",
      "|",
      "[${{ a }}, 22]",
    ]);
  });
});

describe("workflow files", () => {
  it("gives node-version-file and matrix keys an unreadable entry instead of skipping them", () => {
    const text = [
      "        node-version-file: .nvmrc",
      "      matrix:",
      "        node: [20, 22]",
      "        node_version: 24",
      "      node-version: 24",
      "        nodes: [1]",
    ].join("\n");
    const entries = nodeVersionsIn(text);
    expect(entries.map(({ version, line }) => ({ version, line }))).toEqual([
      { version: ".nvmrc", line: 1 },
      { version: "[20, 22]", line: 3 },
      { version: "24", line: 4 },
      { version: "24", line: 5 },
    ]);
    expect(entries.slice(0, 3).every((entry) => entry.unreadable)).toBe(true);
    expect(entries[3]!.unreadable).toBeUndefined();
    const rows = classify(
      entries.map((entry) => ({
        kind: "runtime" as const,
        name: "node",
        latest: "26",
        ...entry,
        current: entry.version,
      })),
      { now: NOW, cooldownMinutes: COOLDOWN, allowlist: [] },
    );
    expect(rows.map((row) => row.status)).toEqual([
      "unreadable",
      "unreadable",
      "unreadable",
      "warn",
    ]);
  });

  it("reads a CRLF workflow file with the right lines and clean values", () => {
    const text = "steps:\r\n  - node-version: 24\r\n  - node-version: '22' # old\r\n";
    expect(nodeVersionsIn(text)).toEqual([
      { version: "24", line: 2 },
      { version: "22", line: 3 },
    ]);
  });
});

describe("pnpm outdated input", () => {
  it("strips the version from a name@version key of a newer pnpm", () => {
    const json = {
      "is-odd@3.0.0": { current: "3.0.0", latest: "3.0.1" },
      "@scope/pkg@1.2.3": { current: "1.2.3", latest: "2.0.0" },
      plain: { current: "1.0.0", latest: "1.0.1" },
    };
    expect(findingsFromPnpmOutdated(json).map((finding) => finding.name)).toEqual([
      "@scope/pkg",
      "is-odd",
      "plain",
    ]);
  });

  it("maps the JSON to findings and skips an entry without an installed version", () => {
    const json = {
      zod: { current: "4.6.7", latest: "5.0.0", dependentPackages: [{ name: "slotmirror" }] },
      missing: { latest: "1.0.0" },
    };
    expect(findingsFromPnpmOutdated(json)).toEqual([
      { kind: "dependency", name: "zod", current: "4.6.7", latest: "5.0.0", where: "slotmirror" },
    ]);
  });

  it("falls back to the lockfile version when nothing is installed", () => {
    const json = { hono: { current: null, wanted: "4.13.20", latest: "4.13.23" } };
    expect(findingsFromPnpmOutdated(json)[0]).toMatchObject({ current: "4.13.20" });
    expect(findingsFromPnpmOutdated({})).toEqual([]);
  });
});

describe("registry dates", () => {
  const times = {
    created: "2020-01-01T00:00:00Z",
    "11.0.0": "2026-01-01T00:00:00Z",
    "12.0.0-rc.1": "2026-11-01T00:00:00Z",
    "12.0.0": "2026-11-20T00:00:00Z",
    "12.0.1": "2026-11-25T00:00:00Z",
  };

  const options = { now: NOW, cooldownMinutes: COOLDOWN };

  it("takes the first stable release of the newest major and ignores prereleases", () => {
    expect(pickTarget(times, { ...options, current: "11.0.0", distLatest: "12.0.1" })).toEqual({
      latest: "12.0.1",
      firstReleased: Date.parse("2026-11-20T00:00:00Z"),
    });
    const empty = { created: "2020-01-01T00:00:00Z" };
    expect(pickTarget(empty, { ...options, current: "1.0.0", distLatest: "1.0.0" })).toBeNull();
  });

  it("uses the newest stable release when the latest tag is a prerelease", () => {
    const target = pickTarget(times, { ...options, current: "11.0.0", distLatest: "13.0.0-rc.1" });
    expect(target?.latest).toBe("12.0.1");
  });

  it("targets the older mature major while the newest major is in its cooldown", () => {
    const recent = {
      "5.0.0": "2026-06-01T00:00:00Z",
      "5.2.0": "2026-09-01T00:00:00Z",
      "6.0.0": "2026-12-01T00:00:00Z",
    };
    const target = pickTarget(recent, { ...options, current: "4.1.0", distLatest: "6.0.0" });
    expect(target).toEqual({
      latest: "5.2.0",
      firstReleased: Date.parse("2026-06-01T00:00:00Z"),
      newerInCooldown: "6.0.0",
    });
    const rows = classify([{ ...dependency({ current: "4.1.0" }), ...target! }], {
      now: NOW,
      cooldownMinutes: COOLDOWN,
      allowlist: [],
    });
    expect(rows[0]!.status).toBe("warn");
    expect(rows[0]!.note).toContain("Newer 6.0.0 is still in its cooldown");
  });

  it("keeps the newest major as the target while no older major is above the install", () => {
    const recent = { "5.0.0": "2026-06-01T00:00:00Z", "6.0.0": "2026-12-01T00:00:00Z" };
    const target = pickTarget(recent, { ...options, current: "5.0.0", distLatest: "6.0.0" });
    expect(target).toEqual({ latest: "6.0.0", firstReleased: Date.parse("2026-12-01T00:00:00Z") });
  });

  it("starts the cooldown of a 0.x package at the first release of its 0.minor line", () => {
    const zero = {
      "0.4.0": "2026-01-01T00:00:00Z",
      "0.5.0": "2026-12-01T00:00:00Z",
      "0.5.1": "2026-12-02T00:00:00Z",
    };
    const target = pickTarget(zero, { ...options, current: "0.4.0", distLatest: "0.5.1" });
    expect(target).toEqual({ latest: "0.5.1", firstReleased: Date.parse("2026-12-01T00:00:00Z") });
  });

  it("ignores alpha builds when it picks the newest Node major", () => {
    const releases = [
      { version: "v27.0.0-alpha.0", date: "2026-10-29" },
      { version: "v26.14.0", date: "2026-11-20" },
      { version: "v26.0.0", date: "2026-05-05" },
    ];
    expect(newestNodeMajor(releases)).toEqual({
      major: 26,
      firstReleased: Date.parse("2026-05-05"),
    });
    expect(newestNodeMajor([{ version: "v27.0.0-alpha.0", date: "2026-10-29" }])).toBeNull();
  });
});

describe("classify", () => {
  const old = NOW - 30 * DAY;

  it("warns when the installed major is behind and the latest major is old enough", () => {
    expect(statusOf(dependency({ firstReleased: old }))).toBe("warn");
  });

  it("does not warn for a major younger than the cooldown, and warns on the third day", () => {
    expect(statusOf(dependency({ firstReleased: NOW - 2 * DAY }))).toBe("cooldown");
    expect(statusOf(dependency({ firstReleased: NOW - 3 * DAY }))).toBe("warn");
  });

  it("warns if the registry gave no release date, because the cooldown is not proven", () => {
    expect(statusOf(dependency({ firstReleased: null }))).toBe("warn");
  });

  it("keeps a minor or patch gap out of the warnings", () => {
    expect(statusOf(dependency({ current: "4.13.20", latest: "4.13.23" }))).toBe("minor");
    expect(statusOf(dependency({ current: "4.13.23", latest: "4.13.23" }))).toBe("current");
  });

  it("skips an allowlisted package until its review date, then warns again", () => {
    const entry = { package: "left-pad", reason: "ADR 12", review: "2026-12-31" };
    const finding = dependency({ firstReleased: old });
    expect(statusOf(finding, [entry])).toBe("allowed");
    expect(statusOf(finding, [{ ...entry, review: "2026-12-01" }])).toBe("warn");
    expect(statusOf(finding, [{ ...entry, package: "other" }])).toBe("warn");
  });

  it("keeps an entry through the end of its review day (UTC) and not after", () => {
    const entry = { package: "left-pad", reason: "ADR 12", review: "2026-12-02" };
    const finding = dependency({ firstReleased: old });
    const at = (time: string) =>
      classify([finding], {
        now: Date.parse(time),
        cooldownMinutes: COOLDOWN,
        allowlist: [entry],
      })[0]!.status;
    expect(at("2026-12-02T00:00:00Z")).toBe("allowed");
    expect(at("2026-12-02T23:59:59Z")).toBe("allowed");
    expect(at("2026-12-03T00:00:00Z")).toBe("warn");
  });

  it("uses the latest valid review date when a package has several entries", () => {
    const finding = dependency({ firstReleased: old });
    const entries = [
      { package: "left-pad", reason: "old", review: "2026-12-01" },
      { package: "left-pad", reason: "new", review: "2026-12-31" },
      { package: "left-pad", reason: "mid", review: "2026-12-15" },
    ];
    const rows = classify([finding], { now: NOW, cooldownMinutes: COOLDOWN, allowlist: entries });
    expect(rows[0]!.status).toBe("allowed");
    expect(rows[0]!.note).toContain("new (review 2026-12-31)");
    const expired = classify([finding], {
      now: NOW,
      cooldownMinutes: COOLDOWN,
      allowlist: [
        { package: "left-pad", reason: "older", review: "2026-11-20" },
        { package: "left-pad", reason: "old", review: "2026-12-01" },
      ],
    });
    expect(expired[0]!.status).toBe("warn");
    expect(expired[0]!.note).toContain("expired 2026-12-01");
  });

  it("names an expired allowlist entry in the warning", () => {
    const rows = classify([dependency({ firstReleased: old })], {
      now: NOW,
      cooldownMinutes: COOLDOWN,
      allowlist: [{ package: "left-pad", reason: "ADR 12", review: "2026-12-01" }],
    });
    expect(rows[0]!.note).toContain("expired 2026-12-01");
  });

  it("warns for a 0.x package whose minor is behind, and names the breaking line", () => {
    const finding = dependency({ current: "0.4.9", latest: "0.5.0", firstReleased: old });
    const row = classify([finding], { now: NOW, cooldownMinutes: COOLDOWN, allowlist: [] })[0]!;
    expect(row.status).toBe("warn");
    expect(row.note).toContain("line 0.4 is behind 0.5");
  });

  it("holds a 0.x minor bump in the cooldown, and keeps a 0.x patch gap out of the warnings", () => {
    const young = dependency({ current: "0.4.9", latest: "0.5.0", firstReleased: NOW - DAY });
    expect(statusOf(young)).toBe("cooldown");
    expect(statusOf(dependency({ current: "0.5.1", latest: "0.5.9" }))).toBe("minor");
  });

  it("compares a prerelease pnpm version by its major", () => {
    const tool: Finding = {
      kind: "tool",
      name: "pnpm",
      current: "11.0.0-rc.1",
      latest: "12.0.1",
      firstReleased: old,
    };
    expect(statusOf(tool)).toBe("warn");
  });

  it("reports a version that cannot be read as its own annotation, not as outdated", () => {
    const unreadable = ["lts/*", "node", "${{ matrix.node }}", "[${{ a }}, 22]", "|", ""];
    for (const current of unreadable) {
      const node: Finding = { kind: "runtime", name: "node", current, latest: "26" };
      const row = classify([node], { now: NOW, cooldownMinutes: COOLDOWN, allowlist: [] })[0]!;
      expect(row.status).toBe("unreadable");
    }
    const rows = classify([{ kind: "runtime", name: "node", current: "lts/*", latest: "26" }], {
      now: NOW,
      cooldownMinutes: COOLDOWN,
      allowlist: [],
    });
    const lines = warningLines(rows);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("title=Unreadable");
    expect(lines[0]).toContain("node lts/*: cannot check");
    expect(summaryMarkdown(rows)).toContain("unreadable");
  });

  it("treats a runtime on the newest major as current whatever its minor and quoting", () => {
    for (const current of ["26", "26.x", "26.1.0", "v26"]) {
      expect(statusOf({ kind: "runtime", name: "node", current, latest: "26" })).toBe("current");
    }
    expect(statusOf({ kind: "runtime", name: "node", current: "24", latest: "26" })).toBe("warn");
  });

  it("treats a missing cooldown setting as no cooldown", () => {
    const rows = classify([dependency({ firstReleased: NOW })], {
      now: NOW,
      cooldownMinutes: null,
      allowlist: [],
    });
    expect(rows[0]!.status).toBe("warn");
  });
});

describe("registry target", () => {
  it("turns a missing target into an unreadable row, not a dropped finding", () => {
    const finding = dependency({});
    const rows = classify(
      [
        withTarget(
          finding,
          pickTarget(
            {},
            { current: "1.0.0", distLatest: "2.0.0", now: NOW, cooldownMinutes: COOLDOWN },
          ),
        ),
      ],
      {
        now: NOW,
        cooldownMinutes: COOLDOWN,
        allowlist: [],
      },
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ status: "unreadable", name: "left-pad" });
    expect(rows[0]!.note).toContain("no stable release");
    expect(summaryMarkdown(rows)).toContain(
      "| Dependency | left-pad | 1.0.0 | 2.0.0 | unreadable:",
    );
  });

  it("merges a found target into the finding", () => {
    expect(withTarget(dependency({}), { latest: "3.0.0", firstReleased: 5 })).toMatchObject({
      latest: "3.0.0",
      firstReleased: 5,
    });
  });
});

describe("allowlist file", () => {
  it("accepts a complete entry and reports an invalid one", () => {
    const good = { package: "zod", reason: "ADR 3", review: "2027-01-15" };
    const { entries, problems } = parseAllowlist([
      good,
      { package: "x" },
      { ...good, review: "soon" },
    ]);
    expect(entries).toEqual([good]);
    expect(problems).toHaveLength(2);
    expect(parseAllowlist([])).toEqual({ entries: [], problems: [] });
    expect(parseAllowlist({}).problems).toHaveLength(1);
  });

  it("rejects a review date that does not exist on the calendar", () => {
    const good = { package: "zod", reason: "ADR 3", review: "2027-02-28" };
    const { entries, problems } = parseAllowlist([
      good,
      { ...good, review: "2026-02-31" },
      { ...good, review: "2026-13-01" },
    ]);
    expect(entries).toEqual([good]);
    expect(problems).toHaveLength(2);
  });
});

describe("failing sources", () => {
  it("turns a malformed allowlist file into one problem and no entries", () => {
    const { entries, problems } = readAllowlist("[{ not json");
    expect(entries).toEqual([]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("not valid JSON");
    expect(
      readAllowlist('[{"package":"zod","reason":"ADR 3","review":"2027-01-15"}]').entries,
    ).toHaveLength(1);
  });

  it("records a failed source as a problem and still runs the next one", async () => {
    const problems: string[] = [];
    const ran: string[] = [];
    await attempt(problems, "Registry lookup of zod", () => {
      throw new Error("https://registry.npmjs.org/zod answered 503");
    });
    await attempt(problems, "The Node check", () => {
      ran.push("node");
    });
    expect(problems).toEqual([
      "Registry lookup of zod failed: https://registry.npmjs.org/zod answered 503",
    ]);
    expect(ran).toEqual(["node"]);
  });
});

describe("output", () => {
  const rows = classify(
    [
      dependency({ firstReleased: NOW - 30 * DAY }),
      dependency({ name: "hono", current: "4.1.0", latest: "4.2.0" }),
      {
        kind: "runtime",
        name: "node",
        current: "24",
        latest: "26",
        file: ".github/workflows/ci.yml",
        line: 26,
      },
    ],
    { now: NOW, cooldownMinutes: COOLDOWN, allowlist: [] },
  );

  it("writes a warning only for the findings with status warn, with file and line when known", () => {
    const lines = warningLines(rows);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^::warning title=Outdated dependency::left-pad 1\.0\.0 -> 2\.0\.0/);
    expect(lines[1]).toContain("file=.github/workflows/ci.yml,line=26,");
    expect(lines.join("\n")).not.toContain("hono");
  });

  it("escapes percent, CR and LF in a warning message", () => {
    expect(escapeCommandData("a%b\r\nc")).toBe("a%25b%0D%0Ac");
    expect(problemLine("failed: 100%\nnext")).toBe(
      "::warning title=Outdated check::failed: 100%25%0Anext",
    );
    const [line] = warningLines(
      classify([dependency({ name: "50%\nx", firstReleased: NOW - 30 * DAY })], {
        now: NOW,
        cooldownMinutes: COOLDOWN,
        allowlist: [],
      }),
    );
    expect(line).toContain("50%25%0Ax 1.0.0");
    expect(line).not.toMatch(/[\r\n]/);
  });

  it("lists minor gaps in the summary and counts the warnings", () => {
    const markdown = summaryMarkdown(rows);
    expect(markdown).toContain("| Dependency | hono | 4.1.0 | 4.2.0 | minor |");
    expect(markdown).toContain("Warnings: 2.");
  });
});
