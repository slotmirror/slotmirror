// Proves that the npm package is publishable, without publishing it: packs cli/ with `npm pack`,
// checks the file list, the size budget and the manifest, installs the tarball into an empty folder
// with no registry access, runs the installed command and type-checks an import of the client.
// Run after `pnpm build`. Usage: node scripts/verify-package.ts [--out <folder for the tarball>]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";

const PACKAGE_DIR = resolve(import.meta.dirname, "..");
const WINDOWS = process.platform === "win32";

// Budgets. The measured package is about 60 KB packed and 200 KB unpacked; a budget at twice that
// fails on an accidental source map, test or generated file, not on normal growth.
const MAX_PACKED_BYTES = 120_000;
const MAX_UNPACKED_BYTES = 400_000;

// What a user needs: the three files npm always shows, and the compiled command and client. The
// compiled files must be exactly what `tsc -p tsconfig.build.json` emits from src/: a `.js` and a
// `.d.ts` per `.ts` source. An extra file (a stale build, a test, a map) or a missing one fails.
const FIXED_FILES = ["package.json", "README.md", "LICENSE"];

/** The `dist/` paths that `tsc` emits for the sources: `src/a/b.ts` gives `dist/a/b.js` and `.d.ts`. */
async function expectedDistFiles(): Promise<string[]> {
  const sources = await readdir(join(PACKAGE_DIR, "src"), { recursive: true });
  return sources
    .map((path) => path.split("\\").join("/"))
    .filter((path) => path.endsWith(".ts"))
    .flatMap((path) => {
      const stem = path.slice(0, -".ts".length);
      return [`dist/${stem}.js`, `dist/${stem}.d.ts`];
    });
}
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall", "prepare"];

interface PackEntry {
  filename: string;
  size: number;
  unpackedSize: number;
  files: { path: string; size: number }[];
}

const problems: string[] = [];
/** Prints every finding and ends the process with exit code 1. */
function fail(): never {
  console.error(`verify-package failed:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  process.exit(1);
}

const check = (ok: boolean, message: string): void => {
  if (!ok) problems.push(message);
};

/** Runs a command and returns its output. Throws, with the output, if it exits non-zero. */
function run(command: string, args: string[], cwd: string): string {
  try {
    // On Windows npm and the .bin shims are .cmd files, which need a shell.
    return execFileSync(command, args, {
      cwd,
      encoding: "utf8",
      shell: WINDOWS,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string; message: string };
    throw new Error(
      `${command} ${args.join(" ")} failed: ${failed.message}\n${failed.stdout ?? ""}${failed.stderr ?? ""}`,
    );
  }
}

function outFolder(): Promise<string> {
  const flag = process.argv.indexOf("--out");
  const given = flag === -1 ? undefined : process.argv[flag + 1];
  if (flag !== -1 && given === undefined) throw new Error("--out needs a folder");
  return given === undefined
    ? mkdtemp(join(tmpdir(), "slotmirror-pack-"))
    : mkdir(resolve(given), { recursive: true }).then(() => resolve(given));
}

const manifest = JSON.parse(await readFile(join(PACKAGE_DIR, "package.json"), "utf8")) as {
  name: string;
  version: string;
  private?: boolean;
  dependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  bin?: Record<string, string>;
  engines?: { node?: string };
  repository?: { url?: string };
  publishConfig?: { access?: string; provenance?: boolean };
};

check(manifest.name === "slotmirror", `the name is ${manifest.name}, not slotmirror`);
check(manifest.private !== true, "package.json is private: npm refuses to publish it");
check(
  Object.keys(manifest.dependencies ?? {}).length === 0,
  `dependencies must stay empty, found ${Object.keys(manifest.dependencies ?? {}).join(", ")}`,
);
for (const name of INSTALL_SCRIPTS) {
  check(
    manifest.scripts?.[name] === undefined,
    `the install-time script "${name}" would run on every user machine`,
  );
}
// npm rewrites "./dist/bin.js" to "dist/bin.js" on publish and warns that the bin "was invalid and removed".
check(manifest.bin?.slotmirror === "dist/bin.js", "bin.slotmirror must be dist/bin.js");
check(manifest.engines?.node !== undefined, "engines.node is missing");
check(
  manifest.repository?.url === "git+https://github.com/slotmirror/slotmirror.git",
  "repository.url must match the GitHub repository, or provenance fails",
);
check(
  manifest.publishConfig?.access === "public" && manifest.publishConfig.provenance === true,
  "publishConfig must set access public and provenance true",
);
check(
  readFileSync(join(PACKAGE_DIR, "LICENSE"), "utf8") ===
    readFileSync(join(PACKAGE_DIR, "..", "LICENSE"), "utf8"),
  "cli/LICENSE differs from the LICENSE of the repository",
);
check(
  existsSync(join(PACKAGE_DIR, "dist", "bin.js")),
  "dist/bin.js is missing: run `pnpm build` first",
);

if (problems.length === 0) {
  const out = await outFolder();
  const [packed] = JSON.parse(
    run("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", out], PACKAGE_DIR),
  ) as PackEntry[];
  if (packed === undefined) throw new Error("npm pack printed no result");
  const paths = packed.files.map((file) => file.path);

  const expected = [...FIXED_FILES, ...(await expectedDistFiles())];
  for (const path of paths) {
    check(expected.includes(path), `the tarball holds an unexpected file: ${path}`);
  }
  for (const path of expected) check(paths.includes(path), `the tarball lacks ${path}`);
  check(
    !paths.some((path) => path.endsWith(".map")),
    "the tarball holds a source map; the package ships none",
  );
  check(
    packed.size <= MAX_PACKED_BYTES,
    `packed size ${packed.size} B is over ${MAX_PACKED_BYTES} B`,
  );
  check(
    packed.unpackedSize <= MAX_UNPACKED_BYTES,
    `unpacked size ${packed.unpackedSize} B is over ${MAX_UNPACKED_BYTES} B`,
  );

  const tarball = join(out, packed.filename);
  console.log(`tarball: ${tarball}`);
  console.log(`files: ${paths.length}, packed ${packed.size} B, unpacked ${packed.unpackedSize} B`);

  // A wrong file list or size makes an install pointless. Report it now, with every finding.
  if (problems.length > 0) fail();

  // An empty folder with no registry: the package has no dependencies, so the install needs only
  // the tarball. `--offline` makes any registry request fail the install.
  const consumer = await mkdtemp(join(tmpdir(), "slotmirror-consumer-"));
  await writeFile(
    join(consumer, "package.json"),
    '{"name":"consumer","private":true,"type":"module"}\n',
  );
  run(
    "npm",
    [
      "install",
      tarball,
      "--offline",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--no-package-lock",
    ],
    consumer,
  );
  const installed = join(
    consumer,
    "node_modules",
    ".bin",
    WINDOWS ? "slotmirror.cmd" : "slotmirror",
  );
  const version = run(installed, ["--version"], consumer).trim();
  check(
    version === manifest.version,
    `--version printed "${version}", expected ${manifest.version}`,
  );
  const help = run(installed, ["--help"], consumer);
  check(help.startsWith("Usage: slotmirror"), "--help does not start with the usage line");
  console.log(`installed command: ${version}, node ${process.version}`);

  // The declarations must resolve in a consumer, with their own files checked (no skipLibCheck).
  await writeFile(
    join(consumer, "consumer.ts"),
    'import { createClient, type SlotmirrorClient } from "slotmirror/client";\n' +
      "export const make = (): SlotmirrorClient =>\n" +
      '  createClient({ baseUrl: "https://sync.example.com", token: "sm_pat_x", userAgent: "t" });\n',
  );
  await writeFile(
    join(consumer, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        module: "nodenext",
        moduleResolution: "nodenext",
        target: "es2024",
        lib: ["es2024", "dom"],
        strict: true,
        noEmit: true,
        types: [],
      },
      files: ["consumer.ts"],
    }),
  );
  run(
    join(PACKAGE_DIR, "node_modules", ".bin", WINDOWS ? "tsc.cmd" : "tsc"),
    ["-p", "tsconfig.json"],
    consumer,
  );
  console.log("types of slotmirror/client resolve in a consumer");
}

if (problems.length > 0) fail();
