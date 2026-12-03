/**
 * Runtime import cycles from a dependency-cruiser JSON report. dependency-cruiser reports only the
 * shortest cycle per edge, so a runtime cycle with a shorter way back through a type-only import is
 * never reported. This reads the graph of runtime edges and finds every strongly connected
 * component instead. A component of two or more modules is a runtime cycle, and so is one module
 * with an import of itself.
 *
 * Limit: dependency-cruiser marks `import { type X } from "./m"` and `export { type X } from "./m"`
 * as type-only, but with `verbatimModuleSyntax` TypeScript still emits `import {} from "./m"` and
 * `export {} from "./m"`, which load the module. The oxlint rule `typescript/no-import-type-side-effects`
 * bans the import form. No lint rule covers the export form, so `typeOnlyReExports` finds it in
 * the syntax tree and the script fails on it.
 */
import { parseSync } from "@swc/core";

/**
 * @param {{ modules: Array<{ source: string, dependencies: Array<{ resolved: string, dependencyTypes: string[] }> }> }} report
 * @returns {string[][]} sorted components that are runtime cycles, sorted among themselves
 * @throws {Error} if the report has no modules, because an empty graph has no cycles by accident
 */
export function runtimeComponents(report) {
  if (!Array.isArray(report?.modules) || report.modules.length === 0) {
    throw new Error("the dependency report has no modules, so the graph is broken");
  }
  const known = new Set(report.modules.map((module) => module.source));
  const edges = new Map();
  for (const module of report.modules) {
    const targets = module.dependencies
      .filter((dependency) => !dependency.dependencyTypes.includes("type-only"))
      .map((dependency) => dependency.resolved)
      .filter((resolved) => known.has(resolved));
    edges.set(module.source, targets);
  }
  return stronglyConnected(edges)
    .filter(
      (component) =>
        component.length >= 2 || (edges.get(component[0]) ?? []).includes(component[0]),
    )
    .map((component) => component.toSorted((a, b) => a.localeCompare(b)))
    .toSorted((a, b) => a[0].localeCompare(b[0]));
}

/** Tarjan's algorithm, iterative so that a deep import chain cannot overflow the stack. */
function stronglyConnected(edges) {
  const index = new Map();
  const low = new Map();
  const onStack = new Set();
  const stack = [];
  const components = [];
  let counter = 0;

  for (const root of edges.keys()) {
    if (index.has(root)) continue;
    const work = [{ node: root, next: 0 }];
    index.set(root, counter);
    low.set(root, counter++);
    stack.push(root);
    onStack.add(root);
    while (work.length > 0) {
      const frame = work[work.length - 1];
      const targets = edges.get(frame.node) ?? [];
      if (frame.next < targets.length) {
        const target = targets[frame.next++];
        if (!index.has(target)) {
          index.set(target, counter);
          low.set(target, counter++);
          stack.push(target);
          onStack.add(target);
          work.push({ node: target, next: 0 });
        } else if (onStack.has(target)) {
          low.set(frame.node, Math.min(low.get(frame.node), index.get(target)));
        }
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.node, Math.min(low.get(parent.node), low.get(frame.node)));
      if (low.get(frame.node) === index.get(frame.node)) {
        const component = [];
        let member;
        do {
          member = stack.pop();
          onStack.delete(member);
          component.push(member);
        } while (member !== frame.node);
        components.push(component);
      }
    }
  }
  return components;
}

/**
 * Parses the baseline file: a JSON array of components, each an array of module paths.
 * @param {string} text content of the baseline file
 * @returns {string[][]}
 * @throws {Error} if the text is not JSON or does not have that shape
 */
export function parseBaseline(text) {
  let baseline;
  try {
    baseline = JSON.parse(text);
  } catch {
    throw new Error("the baseline is not valid JSON");
  }
  const valid =
    Array.isArray(baseline) &&
    baseline.every(
      (component) =>
        Array.isArray(component) && component.every((module) => typeof module === "string"),
    );
  if (!valid) throw new Error("the baseline must be an array of arrays of module paths");
  return baseline;
}

/**
 * A component is known if it is a subset of one baseline component. A component that grows by
 * one module is new.
 * @param {string[][]} components
 * @param {string[][]} baseline
 * @returns {string[][]} the components that the baseline does not cover
 */
export function unknownComponents(components, baseline) {
  return components.filter(
    (component) => !baseline.some((known) => component.every((module) => known.includes(module))),
  );
}

/**
 * Finds `export { type X } from "./m"`: a re-export with at least one specifier, all of them inline
 * types. The graph counts it as type-only, but TypeScript emits `export {} from "./m"`. The fix is
 * `export type { X } from "./m"`, which TypeScript erases. Reads the syntax tree, so comments,
 * strings and a value named `type` do not count.
 * @param {string} text source of one file
 * @param {boolean} [tsx] parse JSX, for a `.tsx` file
 * @returns {string[]} the module specifier of each such re-export
 */
export function typeOnlyReExports(text, tsx = false) {
  const { body } = parseSync(text, { syntax: "typescript", tsx });
  return body
    .filter(
      (node) =>
        node.type === "ExportNamedDeclaration" &&
        node.source &&
        !node.typeOnly &&
        node.specifiers.length > 0 &&
        node.specifiers.every((specifier) => specifier.isTypeOnly),
    )
    .map((node) => node.source.value);
}
