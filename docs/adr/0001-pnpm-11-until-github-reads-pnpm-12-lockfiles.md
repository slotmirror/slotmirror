# 0001. pnpm 11 until GitHub reads pnpm 12 lockfiles

- Status: accepted
- Date: 2026-12-02
- Review date: 2027-03-01, or earlier when GitHub's dependency graph reads two-document pnpm lockfiles

## Context

The repository uses the newest release of its tools. pnpm 12 is newer than pnpm 11.

When `packageManager` pins pnpm 12, pnpm 12 writes `pnpm-lock.yaml` as two YAML documents. GitHub's
dependency graph does not detect dependencies in such a file. See the list of supported ecosystems:
https://docs.github.com/en/code-security/supply-chain-security/understanding-your-software-supply-chain/dependency-graph-supported-package-ecosystems

Without the graph, Dependabot security alerts and dependency review stop working. Twelve of the 24
past alerts of this repository were transitive. Only the graph reports them.

pnpm 11 does not write the second document for a `packageManager` pin below version 12. See the
release notes: https://github.com/pnpm/pnpm/releases/tag/v11.0.0-rc.2

With pnpm 11.29.0, the lockfile is byte-identical to the lockfile that pnpm 10 wrote.

## Decision

Pin `packageManager` to `pnpm@11.29.0`. Do not move to pnpm 12 yet.

pnpm 11 reads no `pnpm` field in `package.json`. The list of packages that may run install scripts
moves to `allowBuilds` in `pnpm-workspace.yaml`.

## Consequences

- Dependabot alerts and dependency review keep working on the lockfile.
- The repository stays one major version behind the newest pnpm.
- Update to pnpm 12 when GitHub's list of supported ecosystems (link above) no longer excludes
  two-document pnpm lockfiles.
- Review this decision on 2027-03-01 at the latest.
