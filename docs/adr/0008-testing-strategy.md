# ADR 0008: Testing strategy with an independent parser

Status: accepted (2026-12-11)

## Context

Self-referential tests can confirm a wrong parser. The task requires a fixed
ICS corpus, an independent Python `icalendar` cross-check, real Chromium E2E,
and evidence that roundtrip/restore guarantees hold.

## Decision

- Vitest covers raw parsing, time semantics, recurrence, jCal conversion,
  conversion gating, bundle import and restore (83 tests).
- `tools/crosscheck.mjs` compares event count, UID, summary, start wall value
  and RRULE presence against Python `icalendar` for all valid ICS fixtures,
  plus re-parses generated bundle ICS in Python.
- Playwright tests the built site in Chromium: sample ICS, bundle, file picker,
  drag/drop, damaged input, jCal input, downloads and info dialog.
- A network assertion aborts any cross-origin request during a workbench flow.

## Consequences

- Independent semantic validation of the skeleton and of generated bundle ICS.
- Python is required only for this gate, not for the SDK runtime.
- E2E runs against a production build, not a dev server.
