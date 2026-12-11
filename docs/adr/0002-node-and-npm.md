# ADR 0002: Node.js LTS and npm as the single package manager

Status: accepted (2026-12-11)

## Context

The task allowed pnpm with justification or a single supported package manager.
pnpm 12 was installed but its build-approval model rejected esbuild's install
script in this fnm-managed environment. `onlyBuiltDependencies`,
`ignoredBuiltDependencies`, `strictDepBuilds`, `allowBuilds` and per-command
config overrides did not produce a usable install; the shim also required
`eval "$(fnm env)"` in every shell.

## Decision

Use Node.js >= 20.19 (developed on Node 26) and npm with a committed
`package-lock.json`. Install with `npm ci` in CI. Do not mix lockfiles.

## Consequences

- Reproducible installs on Windows and Linux with the standard Node toolchain.
- esbuild's binary works despite an npm warning about install-script coverage;
  `npx esbuild --version` is part of the smoke check.
- Contributors must not add pnpm/yarn lockfiles.
