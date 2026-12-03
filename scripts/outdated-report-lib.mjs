/**
 * The pure part of `scripts/outdated-report.mjs`: version comparison, the release cooldown and the
 * decision which finding is a warning. No network, no file access, no clock: the caller passes
 * every input, so tests need no mocks.
 *
 * Rule: use the newest version of every dependency, tool and runtime, new majors included. A major
 * that is younger than the release cooldown is not yet a warning, because the install itself
 * refuses it (`minimumReleaseAge` in `pnpm-workspace.yaml`). Minor and patch gaps are Dependabot's
 * job and show only in the summary. Below major 1, semver lets a minor bump break the API, so a
 * "line" is the major, or the `0.minor` pair for a 0.x package.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** The major of `10.32.1`, `v24` or `24.x`. Returns `NaN` for text without a leading number. */
export function majorOf(version) {
  const match = /^v?(\d+)/.exec(String(version).trim());
  return match ? Number(match[1]) : Number.NaN;
}

/** The breaking line of a version: its major, plus the minor while the major is 0. */
export function lineOf(version) {
  const match = /^v?(\d+)(?:\.(\d+))?/.exec(String(version).trim());
  if (!match) return null;
  const major = Number(match[1]);
  return { major, minor: major === 0 ? Number(match[2] ?? 0) : 0 };
}

function compareLines(a, b) {
  return a.major - b.major || a.minor - b.minor;
}

/** True if the line of `latest` is above the line of `current`. False if either is unreadable. */
export function isBehind(current, latest) {
  const [a, b] = [lineOf(current), lineOf(latest)];
  return Boolean(a && b) && compareLines(b, a) > 0;
}

function lineLabel(line) {
  return line.major === 0 ? `0.${line.minor}` : String(line.major);
}

/** `12.0.1` and `12.0.1+build` are stable; `12.0.0-rc.1` and `latest` are not. */
export function isStableVersion(version) {
  return /^\d+\.\d+\.\d+(?:\+.*)?$/.test(String(version));
}

/** A plain version that a comparison can use: `26`, `v26`, `26.x`, `26.1.0`. */
function isReadableVersion(version) {
  return /^v?\d+(?:\.(?:\d+|x|\*))*(?:-[0-9A-Za-z.-]+)?(?:\+.*)?$/.test(String(version).trim());
}

function compareVersions(a, b) {
  const [x, y] = [a, b].map((version) => version.split(/[-+]/)[0].split(".").map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/**
 * `pnpm@10.32.1+sha512.abc` gives `10.32.1`, `pnpm@11.0.0-rc.1` keeps its prerelease. Returns
 * `null` for another package manager.
 */
export function pnpmVersionOf(packageManager) {
  const match = /^pnpm@(\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?)(?:\+.*)?$/.exec(
    String(packageManager ?? ""),
  );
  return match ? match[1] : null;
}

/** The `minimumReleaseAge` of `pnpm-workspace.yaml` in minutes, or `null` if it is not set. */
export function releaseAgeMinutes(workspaceYaml) {
  const match = /^minimumReleaseAge:\s*(\d+)\s*(?:#.*)?$/m.exec(workspaceYaml);
  return match ? Number(match[1]) : null;
}

function unquote(text) {
  const match = /^(["'])(.*)\1$/.exec(text);
  return match ? match[2] : text;
}

const NODE_KEY = /^\s*(?:-\s*)?(node-version-file|node-version|node_version|node):\s*(.*)$/;

/**
 * Node version entries of one workflow file, with their 1-based line. CRLF files work.
 *
 * - `node-version`: a simple inline list (`[22, 24]`) gives one entry per item. Any other value
 *   (`lts/*`, `${{ matrix.node }}`, a block list or scalar) comes back as its raw text, which
 *   `classify` reports as unreadable.
 * - `node-version-file`, and the matrix keys `node` and `node_version`: the version is not read
 *   here, so each line gives an entry with `unreadable` set to the reason.
 */
export function nodeVersionsIn(workflowText) {
  const found = [];
  workflowText.split(/\r?\n/).forEach((text, index) => {
    const match = NODE_KEY.exec(text);
    if (!match) return;
    const value = match[2].replace(/\s+#.*$/, "").trim();
    if (match[1] !== "node-version") {
      const reason = `\`${match[1]}\` is not read, check the Node version by hand`;
      found.push({ version: unquote(value), line: index + 1, unreadable: reason });
      return;
    }
    const list = /^\[(.*)\]$/.exec(value);
    const items = list ? list[1].split(",").map((item) => unquote(item.trim())) : [];
    const simple = items.length > 0 && items.every((item) => /^[^\s{}[\]]+$/.test(item));
    for (const version of simple ? items : [unquote(value)]) {
      found.push({ version, line: index + 1 });
    }
  });
  return found;
}

/**
 * Turns the JSON of `pnpm outdated -r --format json` into findings. The JSON maps a package name
 * to its versions. Without `node_modules`, `current` is empty and `wanted` is the lockfile
 * version, so `wanted` stands in. A package without either, or without `latest`, is skipped.
 *
 * Limit, measured 2026-12-02: pnpm 10.32.1 keeps one entry per package name. If two workspace
 * projects pin different versions of a package, only one of them shows up here. pnpm 12 keeps
 * both and names the key `name@version`, which this function strips.
 */
export function findingsFromPnpmOutdated(json) {
  const findings = [];
  for (const [key, entry] of Object.entries(json ?? {})) {
    const name = key.replace(/(?<=.)@\d[^@]*$/, "");
    const current = entry?.current ?? entry?.wanted;
    if (!current || !entry?.latest) continue;
    const dependents = (entry.dependentPackages ?? []).map((p) => p.name);
    findings.push({
      kind: "dependency",
      name,
      current,
      latest: entry.latest,
      where: dependents.join(", "),
    });
  }
  return findings.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Picks the version to compare an installed `current` against, from the registry `time` map
 * (`{ "12.0.0": ISO date }`) and the `latest` dist-tag.
 *
 * - Prereleases never count, also as a `latest` tag: the newest stable release stands in.
 * - The newest line (major, or `0.minor`) is the target unless it is younger than the cooldown.
 *   Then the newest older line above `current` that is past the cooldown is the target, and
 *   `newerInCooldown` names the newest version: the package is still behind a mature line.
 * - `firstReleased` is the epoch ms of the first stable release of the target line.
 *
 * Returns `null` if the map holds no stable release.
 */
export function pickTarget(times, { current, distLatest, now, cooldownMinutes }) {
  const stable = Object.keys(times ?? {})
    .filter(isStableVersion)
    .sort(compareVersions);
  if (stable.length === 0) return null;
  const latest = isStableVersion(distLatest) ? distLatest : stable[stable.length - 1];
  const lines = new Map();
  for (const version of stable) {
    const line = lineOf(version);
    const key = lineLabel(line);
    const at = Date.parse(times[version]);
    const entry = lines.get(key) ?? { line, newest: version, first: null };
    entry.newest = version;
    if (Number.isFinite(at) && (entry.first === null || at < entry.first)) entry.first = at;
    lines.set(key, entry);
  }
  const currentLine = lineOf(current);
  const above = [...lines.values()]
    .filter((entry) => !currentLine || compareLines(entry.line, currentLine) > 0)
    .sort((a, b) => compareLines(b.line, a.line));
  const newest = lines.get(lineLabel(lineOf(latest)));
  const cooldownMs = (cooldownMinutes ?? 0) * 60 * 1000;
  const mature = (entry) => entry.first === null || now - entry.first >= cooldownMs;
  if (newest && !mature(newest)) {
    const older = above.find((entry) => compareLines(entry.line, newest.line) < 0 && mature(entry));
    if (older) return { latest: older.newest, firstReleased: older.first, newerInCooldown: latest };
  }
  return { latest, firstReleased: newest?.first ?? null };
}

/**
 * The newest Node major with a release, and the epoch ms of its first release. `releases` is the
 * list of `https://nodejs.org/dist/index.json`, which also holds alpha and nightly builds
 * (`v27.0.0-alpha.0`): those do not count. Returns `null` if no release is left.
 */
export function newestNodeMajor(releases) {
  const stable = (releases ?? []).filter(
    (release) => typeof release?.version === "string" && !release.version.includes("-"),
  );
  if (stable.length === 0) return null;
  const major = Math.max(...stable.map((release) => majorOf(release.version)));
  const dates = stable
    .filter((release) => majorOf(release.version) === major)
    .map((release) => Date.parse(release.date))
    .filter(Number.isFinite);
  return { major, firstReleased: dates.length > 0 ? Math.min(...dates) : null };
}

function isCalendarDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(text))) return false;
  const at = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === text;
}

/** Entries of the allowlist that are valid: `{ package, reason, review: "YYYY-MM-DD" }`. */
export function parseAllowlist(json) {
  const entries = [];
  const problems = [];
  if (!Array.isArray(json)) return { entries, problems: ["The allowlist must be a JSON array."] };
  for (const item of json) {
    const valid =
      typeof item?.package === "string" &&
      typeof item?.reason === "string" &&
      item.reason.trim() !== "" &&
      isCalendarDate(item?.review);
    if (valid) entries.push(item);
    else problems.push(`Invalid allowlist entry: ${JSON.stringify(item)}`);
  }
  return { entries, problems };
}

/** Like `parseAllowlist`, from the file text. Text that is not JSON gives one problem. */
export function readAllowlist(text) {
  try {
    return parseAllowlist(JSON.parse(text));
  } catch (error) {
    return { entries: [], problems: [`The allowlist is not valid JSON: ${error.message}`] };
  }
}

/**
 * Runs one source of the report. If it throws, the failure becomes one problem line in
 * `problems` and the other sources still run.
 */
export async function attempt(problems, label, work) {
  try {
    await work();
  } catch (error) {
    problems.push(`${label} failed: ${error.message}`);
  }
}

/**
 * Decides the status of every finding.
 *
 * - `warn`: the installed line is below the latest line, and the latest line is old enough.
 * - `cooldown`: a newer line exists, but its first release is younger than the cooldown.
 * - `allowed`: a newer line exists, and the allowlist holds the package until a review date
 *   that has not passed: the review day itself counts until its end (UTC). With several entries
 *   for one package, the latest review date wins. After that date the package warns again.
 * - `minor`: the same line, a newer version. Summary only.
 * - `current`: nothing newer. A runtime on the newest major is current, whatever its minor.
 * - `unreadable`: the installed version is not a plain version, or `finding.unreadable` names
 *   another reason (no registry data, a Node version that is not read). Summary only.
 *
 * `finding.firstReleased` is the epoch ms of the first release of the latest line, or `null` if
 * the registry could not tell: such a line warns, because the cooldown is not proven.
 */
export function classify(findings, { now, cooldownMinutes, allowlist }) {
  const cooldownMs = (cooldownMinutes ?? 0) * 60 * 1000;
  return findings.map((finding) => {
    if (finding.unreadable) {
      return { ...finding, status: "unreadable", note: finding.unreadable };
    }
    const currentLine = isReadableVersion(finding.current) ? lineOf(finding.current) : null;
    const latestLine = lineOf(finding.latest);
    if (!currentLine || !latestLine) {
      return { ...finding, status: "unreadable", note: "the version cannot be compared" };
    }
    if (compareLines(latestLine, currentLine) <= 0) {
      const same = finding.current === finding.latest || finding.kind === "runtime";
      return { ...finding, status: same ? "current" : "minor" };
    }
    const noun = latestLine.major === 0 || currentLine.major === 0 ? "line" : "major";
    const allowed = allowlist
      .filter((entry) => entry.package === finding.name)
      .reduce((latest, entry) => (!latest || entry.review > latest.review ? entry : latest), null);
    if (allowed && Date.parse(allowed.review) + DAY_MS > now) {
      return {
        ...finding,
        status: "allowed",
        note: `${allowed.reason} (review ${allowed.review})`,
      };
    }
    if (finding.firstReleased != null && now - finding.firstReleased < cooldownMs) {
      const days = Math.ceil((cooldownMs - (now - finding.firstReleased)) / DAY_MS);
      return {
        ...finding,
        status: "cooldown",
        note: `${noun} ${lineLabel(latestLine)} is too new, ${days} d left`,
      };
    }
    const expired = allowed ? ` Allowlist entry expired ${allowed.review}.` : "";
    const newer = finding.newerInCooldown
      ? ` Newer ${finding.newerInCooldown} is still in its cooldown.`
      : "";
    return {
      ...finding,
      status: "warn",
      note: `${noun} ${lineLabel(currentLine)} is behind ${lineLabel(latestLine)}.${expired}${newer}`,
    };
  });
}

/**
 * Joins a finding with the registry target from `pickTarget`. Without a target (no `time` map,
 * no stable release) the finding becomes an unreadable row, so that it never drops out silently.
 */
export function withTarget(finding, target) {
  if (target) return { ...finding, ...target };
  return { ...finding, unreadable: "the registry holds no stable release to compare with" };
}

const LABEL = { dependency: "Dependency", tool: "Tool", runtime: "Runtime" };

/** Escapes the message of a workflow command (`%`, CR and LF would end or corrupt it). */
export function escapeCommandData(text) {
  return String(text).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

/** One `::warning` line for a problem of the check itself. */
export function problemLine(text) {
  return `::warning title=Outdated check::${escapeCommandData(text)}`;
}

/** One `::warning` line per finding with status `warn` or `unreadable`, so that neither stays silent. */
export function warningLines(rows) {
  return rows
    .filter((row) => row.status === "warn" || row.status === "unreadable")
    .map((row) => {
      const location = row.file ? `file=${row.file},line=${row.line},` : "";
      const kind = LABEL[row.kind].toLowerCase();
      if (row.status === "unreadable") {
        const message = `${row.name} ${row.current}: cannot check, ${row.note}`;
        return `::warning ${location}title=Unreadable ${kind}::${escapeCommandData(message)}`;
      }
      const message = `${row.name} ${row.current} -> ${row.latest}: ${row.note}`;
      return `::warning ${location}title=Outdated ${kind}::${escapeCommandData(message)}`;
    });
}

/** The job summary as a Markdown table. */
export function summaryMarkdown(rows, extra = []) {
  const shown = rows.filter((row) => row.status !== "current");
  const lines = ["### Outdated versions (warn mode)", ""];
  if (shown.length === 0) lines.push("Everything is on the newest version.");
  else {
    lines.push(
      "| Kind | Name | Installed | Latest | Status | Where |",
      "| --- | --- | --- | --- | --- | --- |",
    );
    for (const row of shown) {
      const status = row.note ? `${row.status}: ${row.note}` : row.status;
      lines.push(
        `| ${LABEL[row.kind]} | ${row.name} | ${row.current} | ${row.latest} | ${status} | ${row.where ?? ""} |`,
      );
    }
  }
  const warned = rows.filter((row) => row.status === "warn").length;
  lines.push("", `Warnings: ${warned}. Minor and patch gaps are listed for information.`);
  for (const text of extra) lines.push("", text);
  return lines.join("\n");
}
