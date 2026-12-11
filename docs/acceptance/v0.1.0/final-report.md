# Zakruor 0.1.0 “Genesis” — Final Report

Verdict: **RELEASED_WITH_DECLARED_LIMITATIONS**

Both projects are published as separate public repositories. Zakruor was
published first and verified before Purqiek, and its public release was used
for the joint interchange re-check.

## Publication

| Item | Value |
| --- | --- |
| Repository | https://github.com/styayur/zakruor (public) |
| Branch | `main` |
| Annotated tag | `v0.1.0` → `f83f355d9de0bfa782b8f42e82a0657d9bc95dd4` |
| Release | https://github.com/styayur/zakruor/releases/tag/v0.1.0 |
| Pages | https://styayur.github.io/zakruor/ |
| CI | run 48823736194, success |
| CodeQL | run 48823736221, success |
| Release workflow | run 48823979673, success |
| License | Apache-2.0 |

## Capabilities

- Raw ICS parsing with SHA-256 and byte-exact original restore.
- DATE, FLOATING, ZONED, UTC, and numeric-offset time kinds kept distinct;
  no implied UTC instant for floating or zoned wall times.
- VEVENT, VTIMEZONE, VALARM inspection; unknown components and properties
  preserved rather than dropped.
- DAILY/WEEKLY recurrence preview with COUNT, UNTIL, BYDAY, WKST, RDATE,
  EXDATE, overrides, and cancellations.
- ICS ↔ jCal conversion (declared RFC 7265 subset) with verification.
- Purqiek Discovery Bundle import with schema validation, evidence, and gated
  ICS generation.
- CLI: `inspect`, `validate`, `convert`, `roundtrip`, `import-discovery`.
- Static browser workbench, local-only, no backend or telemetry.
- Lossy and blocked outputs refused by default; `--allow-lossy` required for
  a LOSSY import and never accepted for BLOCKED.

## Gate evidence

| Gate | Result |
| --- | --- |
| TypeScript strict (root + web) | PASS, 0 errors |
| Vitest | PASS, 86 tests |
| Independent Python cross-check | PASS, 12 fixtures |
| Playwright Chromium (local) | PASS, 7 tests |
| Playwright Chromium (public Pages) | PASS, 7 tests |
| Release packaging | PASS, deterministic ZIPs, entries verified |
| SDK tarball install | PASS |
| CLI ZIP extract and run | PASS |
| License audit | PASS, 102 packages, 0 disallowed |
| Secret scan | PASS, 93 files, 0 findings |
| Dependency audit | PASS, 0 vulnerabilities |
| Re-download and SHA-256 | PASS |
| Edge smoke | NOT_TESTED (Edge not installed) |

## Published assets

| Asset | SHA-256 | Bytes |
| --- | --- | --- |
| `zakruor-sdk-v0.1.0.tgz` | `49e0aaa0e211c85f551d79e143cfa0b3aa2dde26ca3356f11f349e5d2846f39b` | 60133 |
| `zakruor-cli-v0.1.0.zip` | `2ab85b93bde5874e2f76d41da84e7c724d3531e45e90e30f49e0b335aee8a70e` | 139407 |
| `zakruor-web-v0.1.0.zip` | `b422d4520fbb2ef58b10da00c3c4ea3a74b26c1732b6fccf40fda775e22c4cab` | 94994 |

All three match the published `SHA256SUMS.txt`. The Linux-built CLI and SDK
differ from the Windows-local build only through LF line endings in text
files; the published bytes are authoritative.

## Joint interchange

Source: fresh export from the Purqiek `v0.1.0` revision E2E harness (the
release extension cannot be granted `activeTab` by automation), imported with
the re-downloaded public Zakruor CLI.

- Bundle SHA-256 `345854f0…`, 7 resources, 10 candidates, 2 originals.
- Default import: exit 3, no ICS written.
- `--allow-lossy`: LOSSY, 8 events included, 2 excluded with `MISSING_START`.
- Independent Python `icalendar` cross-check: 18/18 PASS, including
  byte-verified originals, no token leak, unread resources, UID/start/status
  equality, cancelled event, and undefined `Custom/Office` wall time.
- Evidence: `public-joint/`.

## Performance

50 iterations on Node v26.14.0: inspect basic 0.079 ms median; weekly
recurrence 0.095 ms; 208 KB attendee input 11.13 ms; ICS→jCal 0.164 ms;
jCal→ICS 0.056 ms; bundle import 0.132 ms. Declared baseline: median
conversion under 50 ms below 1 MB, 5 MB hard input limit.

## Declared limitations and unexecuted checks

- Edge is NOT_TESTED.
- Recurrence expansion is DAILY/WEEKLY only; other frequencies preserved.
- jCal is a subset; JSCalendar (RFC 8984) and CalDAV are not implemented.
- Browser support is claimed for Chromium only.
- No blockers remain for the published scope.

## Integrity notes

- Repositories remain separate; there is no third repository and no shared
  runtime package.
- Terics was not modified, committed, or published in this task.
- The account used is `styayur`; no account switching occurred.
- No tag was moved and no force push was used.
- Unexecuted checks are recorded as NOT_TESTED, never PASS.
