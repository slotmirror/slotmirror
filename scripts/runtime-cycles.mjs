/**
 * Complete check for runtime import cycles in src/. The depcruise rule `no-circular` shows the
 * path of a cycle; this script finds every one, because depcruise reports only the shortest
 * cycle per edge. Components that exist on main are in `.runtime-cycles-baseline.json`, so only a
 * new cycle fails. Run it as `pnpm boundaries:cycles`. `--write-baseline` rewrites the baseline
 * after a fix. An optional file argument reads a depcruise JSON report instead of running it.
 */
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { runtimeComponents, unknownComponents } from "./runtime-cycles-lib.mjs";

const run = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE = join(ROOT, ".runtime-cycles-baseline.json");

async function cruise(file) {
  if (file) return JSON.parse(readFileSync(file, "utf8"));
  const { stdout } = await run(
    join(ROOT, "node_modules/.bin/depcruise"),
    ["src", "--config", ".dependency-cruiser.cjs", "--output-type", "json"],
    { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 },
  );
  return JSON.parse(stdout);
}

const args = process.argv.slice(2);
const writeBaseline = args.includes("--write-baseline");
const components = runtimeComponents(await cruise(args.find((arg) => !arg.startsWith("--"))));

if (writeBaseline) {
  writeFileSync(BASELINE, `${JSON.stringify(components, null, 2)}\n`);
  console.log(`runtime cycles: wrote ${components.length} baseline components`);
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(BASELINE, "utf8"));
const fresh = unknownComponents(components, baseline);
if (fresh.length === 0) {
  console.log(`no new runtime import cycles (${components.length} known components)`);
  process.exit(0);
}
for (const component of fresh) {
  console.log(`new runtime import cycle between ${component.length} modules:`);
  for (const module of component) console.log(`  ${module}`);
}
console.log(`new runtime import cycles: ${fresh.length}`);
process.exit(1);
