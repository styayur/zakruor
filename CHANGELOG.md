# Changelog

## Unreleased

Typed jCal, temporal validation and bounded recurrence, byte and loss checks, Bundle graph checks, and CLI atomic writes. See the [candidate migration guide](docs/engineering/candidate.md).

All notable changes to this project are documented here. The format follows
Keep a Changelog and the project uses Semantic Versioning.

## [0.1.0] - 2026-12-11 — Genesis

### Added

- Raw iCalendar document layer with UTF-8 validation, unfolding, component
  tree, limits, SHA-256, and byte-exact original restore.
- Semantic layer for VEVENT identity, UID, SEQUENCE, STATUS, DTSTART/DTEND/
  DURATION time kinds (DATE, floating, zoned, UTC, offset), VTIMEZONE presence,
  VALARM counts, unknown and extension property preservation.
- DAILY and WEEKLY recurrence preview with INTERVAL, COUNT, UNTIL, BYDAY, WKST,
  RDATE, EXDATE, overridden and cancelled instances, within declared limits.
- ICS ⇄ jCal (RFC 7265 subset) conversion with structural verification and
  EXACT / NORMALIZED / PRESERVED / LOSSY / BLOCKED status reporting.
- Purqiek Discovery Bundle `purqiek-discovery/1` import with schema validation,
  integrity checks, sensitive URL handling, exclusion reasons, and reviewed
  ICS generation.
- `zakruor` CLI with inspect, validate, convert, roundtrip and
  import-discovery commands, JSON output and documented exit codes.
- Browser workbench (Vite) with drag/drop, samples, diagnostics, conversion
  downloads, original restore and bundle import.
- Vitest suite, Playwright Chromium E2E, independent Python `icalendar`
  cross-check, license audit, secret scan and GitHub Actions CI.
