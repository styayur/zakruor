# ADR 0004: Own raw parser, ical.js only for RRULE validation

Status: accepted (2026-12-11)

## Context

The task required byte-faithful preservation and honest diagnostics. ical.js
is a mature parser but normalizes structures for application use; relying on
it for the raw layer would lose unknown data or obscure original formatting.

## Decision

Implement the raw ICS and jCal subset in TypeScript. Use ical.js only to
validate RRULE syntax (`ICAL.Recur.fromString`) and to cross-check behavior in
tests. An independent Python `icalendar` parser verifies event skeletons and
generated bundle ICS in a separate process.

## Consequences

- Full control over preservation, limits and diagnostics.
- More parser code to maintain and test.
- The independent Python check reduces the risk of a self-consistent but wrong
  parser.
- No second expansion engine: recurrence preview is our code, constrained to
  DAILY/WEEKLY.
