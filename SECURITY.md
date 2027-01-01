# Security policy

Review calendar data locally before sharing a report. The original file, diagnostics
and converted calendars can all contain private event details. See the
[version 1 migration guide](docs/engineering/candidate.md).

## Reporting

Report vulnerabilities through GitHub Security Advisories on
https://github.com/styayur/zakruor/security/advisories/new . Do not open a public issue for an
unfixed vulnerability. Security fixes cover the current `1.0.x` release line
and the previously listed `0.1.x` line. Include the exact version in reports.

## Threat model

Zakruor processes untrusted calendar files in a browser or local CLI. There is
no backend, account system, telemetry, analytics or remote code loading.

In scope:

- Malformed or hostile ICS/jCal/bundle input (deep nesting, huge lines, many
  components, invalid UTF-8, NUL bytes, entity-like content).
- Parser differentials that could silently drop or misrepresent data.
- Lossy conversions that are not disclosed.
- Sensitive URL leakage from bundles into generated calendars.
- Cross-site scripting in the web workbench through calendar-derived strings.
- Accidental network requests from the static site.

Out of scope: CalDAV/OAuth attacks, server-side injection (no server exists),
and attacks that require modifying the user's local build.

## Controls in v0.1.0

- Hard limits on bytes, components, nesting, line length, instances and bundle
  size; violations produce diagnostics rather than unbounded work.
- Lossy conversion is blocked by default and reported with machine-readable
  codes; verification recomposes and compares structure.
- Bundle integrity: schema validation, referential integrity, original
  SHA-256 checks, duplicate id detection, unsupported schema blocking.
- Sensitive URL detection (userinfo, credential-like query keys) prevents
  copying them into generated ICS.
- The web app renders calendar-derived values through HTML escaping and has no
  `innerHTML` path for unescaped input.
- The web build is static with a strict same-origin design; E2E asserts no
  cross-origin requests.
- CI runs type checking, unit tests, independent-parser cross-check, real
  Chromium E2E, license audit, secret pattern scan and CodeQL.

## Known limitations in v0.1.0

For v1.0.0, see the [time rules](docs/engineering/time-semantics.md) and
[field-level checks](docs/acceptance/rc2/z13-adjudication.md). Version 1 supports
bounded monthly and yearly expansion and uses supported `VTIMEZONE` definitions
from the file for daylight saving transitions. It never substitutes a system
time zone database.

The earlier v0.1.0 release had the following limits.

- No IANA time zone database; VTIMEZONE is preserved, not expanded across DST.
- Recurrence expansion supports DAILY/WEEKLY only; complex rules are preserved
  and flagged, not silently expanded.
- Sensitive URL detection is heuristic by parameter name and does not
  understand every URL scheme.
- Dependency scanning is only as complete as the audits run in CI.
