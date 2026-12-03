/**
 * Runtime import cycles from a dependency-cruiser JSON report. dependency-cruiser reports only the
 * shortest cycle per edge, so a runtime cycle with a shorter way back through a type-only import is
 * never reported. This reads the graph of runtime edges and finds every strongly connected
 * component instead. A component of two or more modules is a runtime cycle.
 */

/**
 * @param {{ modules: Array<{ source: string, dependencies: Array<{ resolved: string, dependencyTypes: string[] }> }> }} report
 * @returns {string[][]} sorted components of two or more modules, sorted among themselves
 */
export function runtimeComponents(report) {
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
    .filter((component) => component.length >= 2)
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
