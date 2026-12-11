# Zakruor 0.1.0 “Genesis” — Acceptance

Status: local gates PASS; public release verification pending.

## Environment

- Windows 10.0.26300, x64
- Node v26.14.0, npm 11.21.3
- Playwright Chromium 160.0.0.0 (headless, `channel: "chromium"`)
- Python 3.15.2 with icalendar 7.3.3 (independent cross-check)
- Microsoft Edge: not installed

## Gate results

| Gate | Status | Evidence |
| --- | --- | --- |
| TypeScript strict typecheck (root + web) | PASS | `npm run typecheck`, 0 errors |
| Vitest | PASS | 86 tests |
| Python cross-check | PASS | 12 fixtures, independent `icalendar` |
| Build (SDK, CLI, web) | PASS | `npm run build` |
| Playwright Chromium E2E | PASS | 7 tests |
| Release packaging | PASS | `release-package.json`, deterministic ZIPs, entries verified |
| SDK tarball install | PASS | `sdk-install-test.json`, 1 event, 0 diagnostics |
| CLI ZIP extract and run | PASS | `cli-zip-test.json`, 1 event, 0 diagnostics |
| Joint interchange with Purqiek | PASS | `joint-interchange.json` |
| License audit | PASS | 102 packages, 0 disallowed |
| Secret scan | PASS | 93 files, 0 findings |
| Dependency audit | PASS | `npm audit --audit-level=high`, 0 vulnerabilities |
| Edge smoke test | NOT_TESTED | Edge not installed |
| Public CI / CodeQL | NOT_TESTED | Not published yet |
| Public Pages | NOT_TESTED | Not published yet |
| Public release asset re-download | NOT_TESTED | Not published yet |

## Observed behavior

- Basic ICS with a `VTIMEZONE` inspects to 1 event with a zoned start and
  end (`America/New_York`), no diagnostics.
- Time kinds stay distinct: `date`, `floating`, `zoned`, `utc`, and numeric
  `offset`. Floating and zoned values are never converted into an implied UTC
  instant.
- Round trip ICS → jCal → ICS is verified, and `restoreOriginal` returns the
  stored bytes with a matching SHA-256; reserialized output is never presented
  as the original file.
- Recurrence preview covers DAILY/WEEKLY with `COUNT`, `UNTIL`, `BYDAY`,
  `WKST`, `RDATE`, `EXDATE`, overrides, and cancellations; other frequencies
  are preserved with diagnostics.
- Discovery Bundle import validates against `purqiek-discovery/1`, reports
  `BUNDLE_UNREAD_RESOURCES` and `BUNDLE_SENSITIVE_URL`, and excludes
  candidates without a start instead of inventing one.
- Lossy output is blocked by default. `import-discovery --to-ics` exits 3 with
  no file for `LOSSY` unless `--allow-lossy` is passed, and for `BLOCKED`
  always.
- The static web workbench makes no backend calls and is loaded from
  `file://` in E2E with zero external requests.

## Joint interchange

The joint evidence uses a bundle produced by the real Purqiek Chromium
scan/export path (not hand-written JSON). Zakruor imported it, generated ICS,
and an independent Python `icalendar` parser validated the result:

- Bundle: 7 resources, 10 candidates, 2 originals, SHA-256 `052c66db…`.
- Both ICS outputs contain 8 events with identical UID sets, start kinds, and
  statuses.
- 2 incomplete candidates excluded with `MISSING_START` and reasons.
- 2 unread resources reported as `BUNDLE_UNREAD_RESOURCES` (PRESERVED).
- Sensitive URL warning emitted; no secret leaked.
- An undefined `Custom/Office` TZID is preserved as a wall time with TZID, not
  as an invented instant.
- Default import writes no ICS (exit 3). The accepted ICS came from the
  explicit `--allow-lossy` path with declared exclusions.
- Derived negative cases — unsupported schema version, corrupt JSON, duplicate
  UID — each exit 3 with no ICS.

Evidence: `joint-interchange.json` and `joint/`.

## Artifacts

| File | SHA-256 | Bytes |
| --- | --- | --- |
| `zakruor-sdk-v0.1.0.tgz` | `d3b6c7d4ae2a4507679371b070b0618c96404d630366ef937a27d38496678600` | 60147 |
| `zakruor-cli-v0.1.0.zip` | `608f9e4100f35f0af27ead00344d9afdcc5e293cd57bc8dada100a1b2da2a2ec` | 139421 |
| `zakruor-web-v0.1.0.zip` | `b422d4520fbb2ef58b10da00c3c4ea3a74b26c1732b6fccf40fda775e22c4cab` | 94994 |

ZIPs use fixed timestamps, forward-slash paths, and deflate level 9. The CLI
and web ZIPs are verified by extraction and entry inspection; the SDK tarball
is verified by installation into a clean project.

## Performance

50 iterations per operation on Node v26.14.0 (win32 x64):

| Operation | Median | p95 | Max |
| --- | --- | --- | --- |
| inspect basic (716 B) | 0.079 ms | 0.182 ms | 0.627 ms |
| inspect weekly recurrence | 0.095 ms | 0.153 ms | 0.227 ms |
| inspect DST boundary | 0.083 ms | 0.140 ms | 0.302 ms |
| inspect large attendee list (208 KB) | 11.13 ms | 15.631 ms | 16.741 ms |
| convert ICS → jCal | 0.164 ms | 0.386 ms | 0.453 ms |
| convert jCal → ICS | 0.056 ms | 0.165 ms | 0.504 ms |
| restore original | 0.024 ms | 0.092 ms | 0.123 ms |
| import Discovery Bundle | 0.132 ms | 0.290 ms | 0.320 ms |

Declared baseline: median conversion under 50 ms for files below 1 MB, and no
operation above the 5 MB input limit. No memory or long-run claim is made.

## Limitations and unexecuted checks

- Edge behavior is NOT_TESTED.
- Public CI, CodeQL, Pages, release assets, and online E2E are NOT_TESTED until
  publication.
- Recurrence expansion is limited to DAILY/WEEKLY; other frequencies are
  preserved, not expanded.
- jCal support is a declared RFC 7265 subset; JSCalendar (RFC 8984) and CalDAV
  are not implemented.

## Verdict

Local acceptance: **PASS with declared limitations**.

Public release: **PENDING** until the repository, CI, Pages, tag, and assets
are published and re-verified. This document will be updated with the final
verdict and public URLs after verification.
