# ADR 0001: TypeScript with strict, browser-compatible SDK

Status: accepted (2026-12-11)

## Context

The same calendar core must run in Node.js (CLI, tests) and in a static browser
workbench, without a backend. The data model benefits from discriminated
unions and exhaustive checks.

## Decision

Use TypeScript 5.9 with `strict` and `noUncheckedIndexedAccess`, ES2022 output,
ESM with `.js` import specifiers. The SDK (`src/`) must not use Node-only APIs;
DOM types are allowed for `TextEncoder`, `crypto` alternatives and URL parsing
without touching the network.

## Consequences

- One implementation shared by CLI, web and tests.
- No separate JavaScript build per runtime.
- Some Node conveniences (Buffer, fs) are unavailable in `src/`; I/O lives in
  `apps/cli`.
- Type-level guarantees reduce silent data-shape regressions.
