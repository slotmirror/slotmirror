export interface Finding {
  kind: "dependency" | "tool" | "runtime";
  name: string;
  current: string;
  latest: string;
  where?: string;
  file?: string;
  line?: number;
  /** Epoch ms of the first release of the latest major, or `null` if unknown. */
  firstReleased?: number | null;
  /** The newest version, if it is younger than the cooldown and `latest` is an older line. */
  newerInCooldown?: string;
  /** Why the row cannot be compared. Set, it forces the status `unreadable`. */
  unreadable?: string;
}
export interface Row extends Finding {
  status: "warn" | "cooldown" | "allowed" | "minor" | "current" | "unreadable";
  note?: string;
}
export interface AllowEntry {
  package: string;
  reason: string;
  review: string;
}
export declare function majorOf(version: string): number;
export declare function lineOf(version: string): { major: number; minor: number } | null;
export declare function isBehind(current: string, latest: string): boolean;
export declare function isStableVersion(version: unknown): boolean;
export declare function pnpmVersionOf(packageManager: unknown): string | null;
export declare function releaseAgeMinutes(workspaceYaml: string): number | null;
export declare function nodeVersionsIn(
  workflowText: string,
): Array<{ version: string; line: number; unreadable?: string }>;
export declare function findingsFromPnpmOutdated(json: unknown): Finding[];
export declare function pickTarget(
  times: Record<string, string> | undefined,
  options: { current: string; distLatest: string; now: number; cooldownMinutes: number | null },
): { latest: string; firstReleased: number | null; newerInCooldown?: string } | null;
export declare function newestNodeMajor(
  releases: Array<{ version: string; date: string }>,
): { major: number; firstReleased: number | null } | null;
export declare function parseAllowlist(json: unknown): {
  entries: AllowEntry[];
  problems: string[];
};
export declare function readAllowlist(text: string): {
  entries: AllowEntry[];
  problems: string[];
};
export declare function attempt(
  problems: string[],
  label: string,
  work: () => unknown,
): Promise<void>;
export declare function classify(
  findings: Finding[],
  options: { now: number; cooldownMinutes: number | null; allowlist: AllowEntry[] },
): Row[];
export declare function withTarget(
  finding: Finding,
  target: { latest: string; firstReleased: number | null; newerInCooldown?: string } | null,
): Finding;
export declare function escapeCommandData(text: string): string;
export declare function problemLine(text: string): string;
export declare function warningLines(rows: Row[]): string[];
export declare function summaryMarkdown(rows: Row[], extra?: string[]): string;
