import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WORKFLOWS = join(import.meta.dirname, "..", ".github", "workflows");

interface NodeSetup {
  line: number;
  version: string | undefined;
  checkLatest: boolean;
}

/** The `actions/setup-node` steps of a workflow: each step ends at the next line of its indent. */
function nodeSetups(workflow: string): NodeSetup[] {
  const lines = workflow.split("\n");
  return lines.flatMap((text, index) => {
    if (!/^\s*(- )?uses: actions\/setup-node@/.test(text)) return [];
    const keyIndent = text.indexOf("uses:");
    const rest = lines.slice(index + 1);
    const end = rest.findIndex((line) => line.trim() !== "" && line.search(/\S/) < keyIndent);
    const step = end === -1 ? rest : rest.slice(0, end);
    const input = (name: string) =>
      step
        .map((line) => new RegExp(`^\\s+${name}:\\s*([^#]+)`).exec(line)?.[1])
        .find((value) => value !== undefined)
        ?.trim()
        .replaceAll(/["']/g, "");
    return [
      {
        line: index + 1,
        version: input("node-version"),
        checkLatest: input("check-latest") === "true",
      },
    ];
  });
}

const isExact = (version: string | undefined) => /^\d+\.\d+\.\d+$/.test(version ?? "");

/** Steps that may run an old release of their major. */
const stale = (setups: NodeSetup[]) =>
  setups.filter((setup) => !isExact(setup.version) && !setup.checkLatest);

describe("node version of the workflows", () => {
  // Without `check-latest`, setup-node takes any release of the major from the runner's tool cache.
  // The cache can lag behind a security release of Node.
  it("is the newest release of its major, or an exact release", () => {
    const files = readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/.test(name));
    const setups = files.flatMap((file) =>
      nodeSetups(readFileSync(join(WORKFLOWS, file), "utf8")).map((setup) => ({
        file,
        ...setup,
      })),
    );

    expect(setups.length).toBeGreaterThan(0);
    expect(setups.filter((setup) => stale([setup]).length > 0)).toEqual([]);
  });

  it("is read per step, in both step notations", () => {
    const setups = nodeSetups(
      [
        "    steps:",
        "      - uses: actions/setup-node@abc # v7",
        "        with:",
        "          node-version: 26",
        "      - name: Node",
        "        uses: actions/setup-node@abc # v7",
        "        with:",
        '          node-version: "26"',
        "",
        "          check-latest: true # newest",
        "      - uses: actions/setup-node@abc # v7",
        "        with:",
        "          node-version: 24.21.0",
        "      - run: node --version",
      ].join("\n"),
    );

    expect(setups).toEqual([
      { line: 2, version: "26", checkLatest: false },
      { line: 6, version: "26", checkLatest: true },
      { line: 11, version: "24.21.0", checkLatest: false },
    ]);
    expect(stale(setups).map((setup) => setup.line)).toEqual([2]);
  });
});
