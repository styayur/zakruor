# Zakruor 0.1.0 “Genesis” — Acceptance

Status: released with declared limitations; public verification PASS.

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
| Public CI | PASS | run 48823736194 on `f83f355` |
| Public CodeQL | PASS | run 48823736221 |
| Public Pages | PASS | https://styayur.github.io/zakruor/ (HTTP 200) |
| Public release and asset re-download | PASS | `SHA256SUMS.txt` verified; CLI and SDK exercised |
| Online Playwright E2E | PASS | 7 tests against Pages |
| Public joint interchange | PASS | public CLI + fresh Purqiek export, 18/18 checks |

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
| `zakruor-sdk-v0.1.0.tgz` | `49e0aaa0e211c85f551d79e143cfa0b3aa2dde26ca3356f11f349e5d2846f39b` | 60133 |
| `zakruor-cli-v0.1.0.zip` | `2ab85b93bde5874e2f76d41da84e7c724d3531e45e90e30f49e0b335aee8a70e` | 139407 |
| `zakruor-web-v0.1.0.zip` | `b422d4520fbb2ef58b10da00c3c4ea3a74b26c1732b6fccf40fda775e22c4cab` | 94994 |

These are the published asset hashes, verified by re-download against
`SHA256SUMS.txt`. The Linux-built CLI and SDK archives differ from the
Windows-local build because text files are checked out with LF line endings;
the web archive is identical. Each archive is internally verified by
extraction or installation, and ZIPs use fixed timestamps, forward-slash
paths, and deflate level 9.

## Public verification

- Repository: https://github.com/styayur/zakruor (public, branch `main`).
- Annotated tag `v0.1.0` targets `f83f355d9de0bfa782b8f42e82a0657d9bc95dd4`.
- CI, CodeQL, and the Pages deployment all succeed on that commit.
- Release https://github.com/styayur/zakruor/releases/tag/v0.1.0 is published,
  not a draft and not a prerelease.
- Re-downloaded assets match `SHA256SUMS.txt`. The extracted CLI ran
  `inspect` on `fixtures/ics/basic.ics` (1 event, SHA-256 `4127a42c…`); the SDK
  tarball installed in a clean project and returned 1 event with 0
  diagnostics.
- Playwright ran 7 tests against the Pages URL with no local server.
- Joint interchange was repeated using the re-downloaded public CLI and a
  fresh Purqiek export produced by the tagged revision's E2E harness. Default
  import exited 3 with no ICS; `--allow-lossy` produced 8 events with 2
  declared exclusions. Independent Python `icalendar` validation passed 18/18
  checks. Evidence: `public-joint/`.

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
- Recurrence expansion is limited to DAILY/WEEKLY; other frequencies are
  preserved, not expanded.
- jCal support is a declared RFC 7265 subset; JSCalendar (RFC 8984) and CalDAV
  are not implemented.
- The workbench is supported in Chromium; other browsers are not claimed.

## Verdict

Public release: **RELEASED_WITH_DECLARED_LIMITATIONS**.

All local and public gates above ran in this revision. The release is complete
and re-verified; Edge behavior and the listed scope limits remain declared
limitations, not failures.
