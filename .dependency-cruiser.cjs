// Module boundaries of the Worker in src/. `pnpm boundaries` checks them; AGENTS.md states the rules.
// Violations that exist on main are in .dependency-cruiser-known-violations.json, so the gate
// reports only new ones. Regenerate that file with `pnpm boundaries:baseline` after a fix.
// The rules check direct imports only. A re-export through a module that a rule allows passes.
const fs = require("node:fs");
const path = require("node:path");

// A module that passes a string literal to `.prepare(` holds SQL. A method with the same name
// that takes no literal (the MCP tool `prepare(args)`) does not count, and neither does SQL that is
// only built in a variable. The list is read from the source on every run, so a new SQL module is
// covered without an edit here.
const sqlModules = fs
  .readdirSync("src", { recursive: true })
  .map((file) => path.posix.join("src", file.split(path.sep).join("/")))
  .filter(
    (file) =>
      /\.tsx?$/.test(file) &&
      !/\.test\.tsx?$/.test(file) &&
      /\.prepare\(\s*[`"']/.test(fs.readFileSync(file, "utf8")),
  );

const escape = (file) => file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "src-not-to-tests-or-tools",
      comment:
        "The Worker bundle holds src/ only. Tests, the scenario suite, scripts and the other " +
        "workspace packages are not deployed.",
      severity: "error",
      from: { path: "^src/" },
      to: { path: "^(test|suite|scripts|website|waitlist|cli)/" },
    },
    {
      name: "cli-not-to-worker",
      comment:
        "The CLI in cli/ ships as its own npm package and talks to the Worker over HTTP only. " +
        "Its types come from the OpenAPI document (cli/src/client/api.gen.ts), not from src/.",
      severity: "error",
      from: { path: "^cli/src/" },
      to: { path: "^(src|test|suite|scripts|website|waitlist)/" },
    },
    {
      name: "cli-node-adapters-only-from-bin",
      comment:
        "cli/src/node/ holds the Node adapters of the CLI: keychain processes, files, loopback " +
        "server, browser. Only the Node entry cli/src/bin.ts wires them, so that the commands " +
        "keep running in the Workers test runtime.",
      severity: "warn",
      from: { path: "^cli/src/", pathNot: "^cli/src/(node/|bin[.]ts$)" },
      to: { path: "^cli/src/node/" },
    },
    {
      name: "cli-client-standalone",
      comment:
        "The REST client in cli/src/client/ is the later SDK. It does not depend on the " +
        "commands, the output or the Node entry of the CLI.",
      severity: "error",
      from: { path: "^cli/src/client/" },
      to: { path: "^cli/src/", pathNot: "^cli/src/client/" },
    },
    {
      name: "mcp-tool-handlers-query-through-read-model",
      comment:
        "MCP tool handlers and the REST API in src/api/ hold no SQL. Each query is a function " +
        "in src/read-model.ts, src/api-tokens.ts, src/audit.ts, src/mcp-oauth.ts or " +
        "src/rule-control.ts, so that a later hosting adapter can replace D1.",
      severity: "error",
      from: { path: "^src/(mcp(-events|-availability|-sync-control)?\\.ts|api/[^/]+\\.ts)$" },
      to: {
        path: sqlModules.map((file) => `^${escape(file)}$`),
        pathNot: ["^src/(read-model|api-tokens|audit|mcp-oauth|rule-control)\\.ts$"],
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "provider-calls-through-account-sync",
      comment:
        "Provider calls go through client() in AccountSync, which runs them one at a time. " +
        "Only the providers and AccountSync may create a calendar client or call providerFetch(). " +
        "This rule owns these two modules; providers-only-from-allowed-callers skips them.",
      severity: "error",
      from: { pathNot: "^src/(providers/|account-sync\\.ts$)" },
      to: {
        path: "^src/providers/(calendar-client|provider-fetch)\\.ts$",
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "providers-only-from-allowed-callers",
      comment:
        "Calendar and OAuth adapters stay behind a short list of callers: AccountSync (sync), " +
        "routes/auth.tsx (OAuth sign-in) and routes/dev.tsx (simulated calendars). Everyone " +
        "else may import only provider-error.ts, which classifies provider errors. Types may " +
        "be imported from anywhere.",
      severity: "error",
      from: {
        path: "^src/",
        pathNot: "^src/(providers/|account-sync\\.ts$|routes/(auth|dev)\\.tsx$)",
      },
      to: {
        path: "^src/providers/",
        pathNot: "^src/providers/(calendar-client|provider-fetch|provider-error)\\.ts$",
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "providers-not-to-upper-layers",
      comment:
        "Adapters depend downwards only: on the sync model in src/sync/ and on shared leaf " +
        "modules, never on the HTTP, page, MCP or AccountSync layers.",
      severity: "error",
      from: { path: "^src/providers/" },
      to: {
        path: "^src/(routes/|pages/|i18n/|runtime/|(app|index|render|account-sync|offboarding|mcp[^/]*|next-[^/]+)\\.tsx?$)",
      },
    },
    {
      name: "sync-model-not-to-upper-layers",
      comment:
        "The sync model in src/sync/ is the base that providers and AccountSync build on. It must " +
        "not depend on adapters, HTTP, pages or AccountSync, so that its tests stay unit tests.",
      severity: "error",
      from: { path: "^src/sync/" },
      to: {
        path: "^src/(providers/|routes/|pages/|i18n/|runtime/|(app|index|render|account-sync|offboarding|mcp[^/]*|next-[^/]+)\\.tsx?$)",
      },
    },
    {
      name: "pages-only-from-http-layer",
      comment:
        "Pages render HTML. Only the HTTP layer (app, routes, render, request guard) and the " +
        "page loaders (src/next-*.ts) use them; domain modules return data.",
      severity: "error",
      from: {
        path: "^src/",
        pathNot: "^src/(pages/|routes/|(app|render|request-guard|next-[^/]+)\\.tsx?$)",
      },
      to: { path: "^src/pages/", dependencyTypesNot: ["type-only"] },
    },
    {
      name: "routes-only-from-app",
      comment: "src/app.tsx mounts every route group. A route group is not a library.",
      severity: "error",
      from: { path: "^src/", pathNot: "^src/(app\\.tsx|routes/)" },
      to: { path: "^src/routes/" },
    },
    {
      name: "runtime-adapters-only-from-entry",
      comment:
        "The core runs on workerd and Node. Only the entry (src/index.tsx) and src/telemetry.ts " +
        "pick a runtime adapter; the core sees the ports in src/runtime/types.ts.",
      severity: "error",
      from: {
        path: "^src/",
        pathNot: "^src/(runtime/|index\\.tsx$|telemetry\\.ts$)",
      },
      to: { path: "^src/runtime/(workers|node)/" },
    },
    {
      name: "no-circular",
      comment:
        "A cycle of runtime imports makes two modules one unit: neither can load, change or be " +
        "tested alone. Break it with an interface in the lower module or an event. This rule " +
        "shows the path of a cycle, but depcruise reports only the shortest cycle per edge. " +
        "`pnpm boundaries:cycles` (scripts/runtime-cycles.mjs) is the complete check.",
      severity: "error",
      from: { path: "^src/" },
      to: { circular: true, viaOnly: { dependencyTypesNot: ["type-only"] } },
    },
    {
      name: "no-circular-through-types",
      comment:
        "A cycle that closes only through a type-only import does not exist at runtime. It is a " +
        "hint that a type sits in the wrong module, not an error.",
      severity: "info",
      from: { path: "^src/" },
      to: { circular: true, via: { dependencyTypes: ["type-only"] } },
    },
  ],
  options: {
    // TypeScript 7 has no JavaScript API yet, so dependency-cruiser parses with swc.
    parser: "swc",
    // Tests next to the code (src/**/*.test.ts) are not in the Worker bundle.
    exclude: { path: "\\.test\\.tsx?$" },
    doNotFollow: {
      path: ["node_modules", "^(test|suite|scripts|website|waitlist)/"],
    },
    enhancedResolveOptions: {
      extensions: [".ts", ".tsx", ".js", ".mjs", ".json"],
    },
  },
};
