import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  runtimeComponents,
  typeOnlyReExports,
  unknownComponents,
  type CruiseReport,
} from "../scripts/runtime-cycles-lib.mjs";

/** Edges as "from>to" for a runtime import, "from>to:type" for a type-only import. */
function report(...edges: string[]): CruiseReport {
  const modules = new Map<string, CruiseReport["modules"][number]>();
  const module = (source: string) => {
    if (!modules.has(source)) modules.set(source, { source, dependencies: [] });
    return modules.get(source)!;
  };
  for (const edge of edges) {
    const [pair = "", kind] = edge.split(":");
    const [from = "", to = ""] = pair.split(">");
    module(to);
    module(from).dependencies.push({
      resolved: to,
      dependencyTypes: kind === "type" ? ["local", "import", "type-only"] : ["local", "import"],
    });
  }
  return { modules: [...modules.values()] };
}

const fresh = (edges: string[], baseline: string[][] = []) =>
  unknownComponents(runtimeComponents(report(...edges)), baseline);

describe("runtime import cycles", () => {
  it("finds a runtime cycle whose reverse edges are type-only", () => {
    const edges = ["a>b", "b>c", "c>a", "b>a:type", "c>b:type", "a>c:type"];
    expect(fresh(edges)).toEqual([["a", "b", "c"]]);
  });

  it("finds a plain runtime cycle", () => {
    expect(fresh(["a>b", "b>a"])).toEqual([["a", "b"]]);
  });

  it("finds a module that imports itself", () => {
    expect(fresh(["a>a", "a>b"])).toEqual([["a"]]);
  });

  it("passes a known self-import", () => {
    expect(fresh(["a>a"], [["a"]])).toEqual([]);
  });

  it("passes a self-import that is type-only", () => {
    expect(fresh(["a>a:type"])).toEqual([]);
  });

  it("passes a cycle that closes only through a type-only import", () => {
    expect(fresh(["a>b", "b>a:type"])).toEqual([]);
  });

  it("passes a graph without a cycle", () => {
    expect(fresh(["a>b", "b>c", "a>c"])).toEqual([]);
  });

  it("passes a known component", () => {
    expect(fresh(["a>b", "b>c", "c>a"], [["a", "b", "c"]])).toEqual([]);
  });

  it("passes a subset of a known component", () => {
    expect(fresh(["a>b", "b>a"], [["a", "b", "c"]])).toEqual([]);
  });

  it("fails a known component that grows by one module", () => {
    const edges = ["a>b", "b>c", "c>a", "c>d", "d>c"];
    expect(fresh(edges, [["a", "b", "c"]])).toEqual([["a", "b", "c", "d"]]);
  });

  it("reports a new cycle next to a known one", () => {
    const edges = ["a>b", "b>a", "x>y", "y>x"];
    expect(fresh(edges, [["a", "b"]])).toEqual([["x", "y"]]);
  });

  it("handles a long import chain", () => {
    const edges = Array.from({ length: 20_000 }, (_, i) => `m${i}>m${i + 1}`);
    expect(fresh([...edges, "m20000>m0"])).toHaveLength(1);
  });
});

const execFileAsync = promisify(execFile);

describe("type-only re-exports", () => {
  it("finds a re-export with only inline type specifiers", () => {
    expect(typeOnlyReExports('export { type X } from "./m";')).toEqual(["./m"]);
    expect(typeOnlyReExports("export {\n  type X,\n  type Y,\n} from './m';")).toEqual(["./m"]);
  });

  it("finds one with a comment inside the braces", () => {
    expect(typeOnlyReExports('export {\n  // why\n  type A,\n} from "./m";')).toEqual(["./m"]);
    expect(typeOnlyReExports('export { /* c */ type A } from "./m";')).toEqual(["./m"]);
  });

  it("finds one in a tsx file", () => {
    expect(typeOnlyReExports('export { type X } from "./m";', true)).toEqual(["./m"]);
  });

  it("passes a re-export that carries a value or is a top-level type export", () => {
    expect(typeOnlyReExports('export { A, type X } from "./m";')).toEqual([]);
    expect(typeOnlyReExports('export type { X } from "./m";')).toEqual([]);
    expect(typeOnlyReExports('export { A } from "./m";')).toEqual([]);
    expect(typeOnlyReExports("export { type X };")).toEqual([]);
    expect(typeOnlyReExports('export * from "./m";')).toEqual([]);
  });

  it("passes an empty re-export, a value named type, and text in comments or strings", () => {
    expect(typeOnlyReExports('export {} from "./m";')).toEqual([]);
    expect(typeOnlyReExports('export { type as foo } from "./m";')).toEqual([]);
    expect(typeOnlyReExports('// export { type X } from "./m";')).toEqual([]);
    expect(typeOnlyReExports("const s = 'export { type X } from \"./m\"';")).toEqual([]);
  });
});

describe("runtime-cycles script output", () => {
  const script = join(import.meta.dirname, "../scripts/runtime-cycles.mjs");

  /** A project root with the given src files, an empty baseline and a graph without edges. */
  async function check(files: Record<string, string>) {
    const root = mkdtempSync(join(tmpdir(), "runtime-cycles-"));
    try {
      mkdirSync(join(root, "src"));
      for (const [name, text] of Object.entries(files))
        writeFileSync(join(root, "src", name), text);
      writeFileSync(join(root, ".runtime-cycles-baseline.json"), "[]");
      writeFileSync(join(root, "report.json"), JSON.stringify(report("a>b", "b>a:type")));
      const cruised = report("a>b", "b>a");
      writeFileSync(join(root, "cycle.json"), JSON.stringify(cruised));
      const run = async (reportName: string) => {
        try {
          const { stdout } = await execFileAsync(
            process.execPath,
            [script, "--root", root, join(root, reportName)],
            { encoding: "utf8" },
          );
          return { code: 0, lines: stdout.trim().split("\n") };
        } catch (error) {
          const { code, stdout } = error as { code: number; stdout: string };
          return { code, lines: stdout.trim().split("\n") };
        }
      };
      return { clean: await run("report.json"), cycle: await run("cycle.json") };
    } finally {
      rmSync(root, { recursive: true });
    }
  }

  it("prints a result line for each check and exits 0 when both are clean", async () => {
    const { clean } = await check({ "a.ts": 'export type { X } from "./b";' });
    expect(clean.code).toBe(0);
    expect(clean.lines).toEqual([
      "no type-only re-exports that load the module",
      "no new runtime import cycles (0 known components)",
    ]);
  });

  it("reports re-exports and still runs the cycle check", async () => {
    const { clean, cycle } = await check({ "a.ts": 'export {\n  // c\n  type X\n} from "./b";' });
    expect(clean.code).toBe(1);
    expect(clean.lines.at(-2)).toBe("type-only re-exports that load the module: 1");
    expect(clean.lines.at(-1)).toMatch(/^no new runtime import cycles/);
    expect(cycle.code).toBe(1);
    expect(cycle.lines).toContain("type-only re-exports that load the module: 1");
    expect(cycle.lines.at(-1)).toBe("new runtime import cycles: 1");
  });
});

describe("runtime-cycles script failures", () => {
  const script = join(import.meta.dirname, "../scripts/runtime-cycles.mjs");
  const goodReport = JSON.stringify(report("a>b", "b>a:type"));

  /** Runs the script on a project root with the given report and baseline file texts. */
  async function exec(reportText: string, baselineText: string | null) {
    const root = mkdtempSync(join(tmpdir(), "runtime-cycles-"));
    try {
      mkdirSync(join(root, "src"));
      writeFileSync(join(root, "report.json"), reportText);
      if (baselineText !== null)
        writeFileSync(join(root, ".runtime-cycles-baseline.json"), baselineText);
      try {
        const { stdout, stderr } = await execFileAsync(
          process.execPath,
          [script, "--root", root, join(root, "report.json")],
          { encoding: "utf8" },
        );
        return { code: 0, stdout, stderr };
      } catch (error) {
        const { code, stdout, stderr } = error as { code: number; stdout: string; stderr: string };
        return { code, stdout, stderr };
      }
    } finally {
      rmSync(root, { recursive: true });
    }
  }

  it("exits 2 on a report with an empty module list", async () => {
    const result = await exec('{"modules": []}', "[]");
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("the dependency report has no modules");
    expect(result.stdout).not.toContain("no new runtime import cycles");
  });

  it("exits 2 on a report without a module list", async () => {
    const result = await exec("{}", "[]");
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("the dependency report has no modules");
  });

  it("exits 2 on a report that does not parse", async () => {
    const result = await exec("{not json", "[]");
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("the check could not run");
  });

  it("exits 2 when the baseline file is missing", async () => {
    const result = await exec(goodReport, null);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("ENOENT");
  });

  it("exits 2 on a baseline that is null", async () => {
    const result = await exec(goodReport, "null");
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("the baseline must be an array of arrays");
  });

  it("exits 2 on a baseline that is an object", async () => {
    const result = await exec(goodReport, "{}");
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("the baseline must be an array of arrays");
  });

  it("exits 2 on a baseline with a component that is not an array of strings", async () => {
    const result = await exec(goodReport, '[["a"], [1]]');
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("the baseline must be an array of arrays");
  });

  it("exits 2 on a baseline that is not JSON", async () => {
    const result = await exec(goodReport, "[[");
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("the baseline is not valid JSON");
  });

  it("still exits 0 on a clean graph with an empty baseline", async () => {
    const result = await exec(goodReport, "[]");
    expect(result.code).toBe(0);
  });
});
