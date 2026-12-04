/**
 * Complete check for runtime import cycles in src/. The depcruise rule `no-circular` shows the
 * path of a cycle; this script finds every one, because depcruise reports only the shortest
 * cycle per edge. Components that exist on main are in `.runtime-cycles-baseline.json`, so only a
 * new cycle fails. Run it as `pnpm boundaries:cycles`. `pnpm boundaries:cycles:baseline`
 * rewrites the baseline after a fix and formats it. An optional file argument reads a depcruise
 * JSON report instead of running it, and `--root <dir>` checks another project root. It also
 * fails on `export { type X } from "./m"`, see `typeOnlyReExports` in the lib. The last lines
 * name each finding kind: `new runtime import cycles: N` and
 * `type-only re-exports that load the module: N`. Exit 2 means the check could not run: an empty
 * or missing module list, a report that does not parse, or a baseline that is missing or not an
 * array of arrays.
 */
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  parseBaseline,
  runtimeComponents,
  typeOnlyReExports,
  unknownComponents,
} from "./runtime-cycles-lib.mjs";

const run = promisify(execFile);
const args = process.argv.slice(2);
const rootIndex = args.indexOf("--root");
const ROOT =
  rootIndex >= 0
    ? resolve(args[rootIndex + 1])
    : join(dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE = join(ROOT, ".runtime-cycles-baseline.json");
const reportFile = args.find((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--root");

async function cruise(file) {
  if (file) return JSON.parse(readFileSync(file, "utf8"));
  const { stdout } = await run(
    join(ROOT, "node_modules/.bin/depcruise"),
    ["src", "--config", ".dependency-cruiser.cjs", "--output-type", "json"],
    { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 },
  );
  return JSON.parse(stdout);
}

/** Re-exports with only inline type specifiers load the module at runtime but look type-only. */
function typeOnlyReExportViolations() {
  const files = readdirSync(join(ROOT, "src"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.[cm]?tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .toSorted((a, b) => a.localeCompare(b));
  return files.flatMap((file) =>
    typeOnlyReExports(readFileSync(file, "utf8"), file.endsWith("x")).map(
      (target) => `${file.slice(ROOT.length + 1)}: ${target}`,
    ),
  );
}

/** Exit 2 means the check could not run, so a broken graph or baseline never passes as clean. */
function abort(error) {
  const reason = error instanceof Error ? error.message : String(error);
  console.error(`runtime cycles: the check could not run: ${reason}`);
  process.exit(2);
}

const writeBaseline = args.includes("--write-baseline");
let reExports;
let components;
try {
  reExports = typeOnlyReExportViolations();
  components = runtimeComponents(await cruise(reportFile));
} catch (error) {
  abort(error);
}

if (writeBaseline) {
  writeFileSync(BASELINE, `${JSON.stringify(components, null, 2)}\n`);
  console.log(`runtime cycles: wrote ${components.length} baseline components`);
  process.exit(0);
}

// Each check prints its own final line, so a wrapper can tell a finished run from a crash.
// The cycle report always runs, also when re-exports are found.
let failed = false;
if (reExports.length > 0) {
  failed = true;
  console.log("re-exports with only inline type specifiers load the module at runtime:");
  for (const reExport of reExports) console.log(`  ${reExport}`);
  console.log('write `export type { X } from "./m"` instead');
  console.log(`type-only re-exports that load the module: ${reExports.length}`);
} else {
  console.log("no type-only re-exports that load the module");
}

let baseline;
try {
  baseline = parseBaseline(readFileSync(BASELINE, "utf8"));
} catch (error) {
  abort(error);
}
const fresh = unknownComponents(components, baseline);
if (fresh.length === 0) {
  console.log(`no new runtime import cycles (${components.length} known components)`);
} else {
  failed = true;
  for (const component of fresh) {
    console.log(`new runtime import cycle between ${component.length} modules:`);
    for (const module of component) console.log(`  ${module}`);
  }
  console.log(`new runtime import cycles: ${fresh.length}`);
}
process.exit(failed ? 1 : 0);
