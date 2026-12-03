/**
 * Warn-mode report of outdated majors: `pnpm outdated -r`, the `packageManager` pnpm and the
 * `node-version` of the workflows, each against the newest major. It never fails: findings and a
 * registry error give `::warning` lines, the exit code stays 0. Run it as `pnpm outdated:report`.
 * Rules and cooldown: `scripts/outdated-report-lib.mjs`. Exemptions: `.github/outdated-allow.json`.
 */
import { execFile } from "node:child_process";
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  attempt,
  classify,
  findingsFromPnpmOutdated,
  isBehind,
  isStableVersion,
  newestNodeMajor,
  nodeVersionsIn,
  pickTarget,
  pnpmVersionOf,
  readAllowlist,
  releaseAgeMinutes,
  summaryMarkdown,
  warningLines,
  problemLine,
  withTarget,
} from "./outdated-report-lib.mjs";

const run = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const REGISTRY = "https://registry.npmjs.org";
const NODE_INDEX = "https://nodejs.org/dist/index.json";
const TIMEOUT_MS = 20_000;

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.json();
}

/** `pnpm outdated` exits 1 when anything is outdated, so the JSON comes from stdout. */
async function pnpmOutdated() {
  try {
    const { stdout } = await run("pnpm", ["outdated", "-r", "--format", "json"], {
      cwd: ROOT,
      maxBuffer: 32 * 1024 * 1024,
    });
    return JSON.parse(stdout || "{}");
  } catch (error) {
    if (error.code === 1 && error.stdout) return JSON.parse(error.stdout);
    throw error;
  }
}

/** A packument: the dist-tags and the `time` map of one registry package. */
function packument(name) {
  return getJson(`${REGISTRY}/${name.replaceAll("/", "%2f")}`);
}

async function main() {
  const now = Date.now();
  const problems = [];
  const rows = [];

  const step = (label, work) => attempt(problems, label, work);

  // Each check prints its warnings as soon as it ends, so a step timeout keeps partial output.
  let printedRows = 0;
  let printedProblems = 0;
  const flush = () => {
    for (const line of warningLines(rows.slice(printedRows))) console.log(line);
    for (const text of problems.slice(printedProblems)) console.log(problemLine(text));
    printedRows = rows.length;
    printedProblems = problems.length;
  };
  const check = async (label, work) => {
    await step(label, work);
    flush();
  };

  let cooldownMinutes = null;
  await check("Reading pnpm-workspace.yaml", () => {
    cooldownMinutes = releaseAgeMinutes(readFileSync(join(ROOT, "pnpm-workspace.yaml"), "utf8"));
  });
  let allowlist = [];
  await check("Reading .github/outdated-allow.json", () => {
    const file = join(ROOT, ".github", "outdated-allow.json");
    const parsed = existsSync(file)
      ? readAllowlist(readFileSync(file, "utf8"))
      : { entries: [], problems: [] };
    allowlist = parsed.entries;
    problems.push(...parsed.problems);
  });
  const options = { now, cooldownMinutes, allowlist };

  // 1. Dependencies of every workspace package.
  await check("pnpm outdated", async () => {
    const ready = [];
    for (const finding of findingsFromPnpmOutdated(await pnpmOutdated())) {
      if (!isBehind(finding.current, finding.latest) && isStableVersion(finding.latest)) {
        ready.push(finding);
        continue;
      }
      await step(`Registry lookup of ${finding.name}`, async () => {
        const doc = await packument(finding.name);
        const target = pickTarget(doc.time, {
          ...options,
          current: finding.current,
          distLatest: finding.latest,
        });
        ready.push(withTarget(finding, target));
      });
    }
    rows.push(...classify(ready, options));
  });

  // 2. The pnpm version of `packageManager`.
  await check("The pnpm check", async () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    const current = pnpmVersionOf(pkg.packageManager);
    if (!current) return;
    const doc = await packument("pnpm");
    const target = pickTarget(doc.time, {
      ...options,
      current,
      distLatest: doc["dist-tags"]?.latest,
    });
    const tool = { kind: "tool", name: "pnpm", current, where: "package.json" };
    rows.push(...classify([withTarget({ ...tool, latest: current }, target)], options));
  });

  // 3. The Node version of the workflows, against the newest major that Node has released.
  await check("The Node check", async () => {
    const newest = newestNodeMajor(await getJson(NODE_INDEX));
    if (!newest) throw new Error("the Node release list holds no stable release");
    const workflowDir = join(ROOT, ".github", "workflows");
    for (const name of readdirSync(workflowDir)
      .filter((file) => /\.ya?ml$/.test(file))
      .sort()) {
      const path = join(workflowDir, name);
      for (const { version, line, unreadable } of nodeVersionsIn(readFileSync(path, "utf8"))) {
        const finding = {
          unreadable,
          kind: "runtime",
          name: "node",
          current: version,
          latest: String(newest.major),
          firstReleased: newest.firstReleased,
          where: `${name}:${line}`,
          file: relative(ROOT, path),
          line,
        };
        rows.push(...classify([finding], options));
      }
    }
  });

  report(
    summaryMarkdown(
      rows,
      problems.map((text) => `Problem: ${text}`),
    ),
  );
}

function report(markdown) {
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  else console.log(`\n${markdown}`);
}

try {
  await main();
} catch (error) {
  console.log(problemLine(`The check did not finish: ${error.message}`));
  report("### Outdated versions (warn mode)\n\nThe check did not finish. Nothing was checked.");
}
