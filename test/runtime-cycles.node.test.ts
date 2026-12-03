import { describe, expect, it } from "vitest";
import {
  runtimeComponents,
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
