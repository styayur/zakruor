# Scope and support matrix — v0.1.0

For the current development branch use the [candidate matrix and migration guide](engineering/candidate.md). This page documents the historical release.

This document is the authoritative statement of what v0.1.0 understands,
preserves, and does not support. "Preserved" means bytes survive round trips;
it is not a claim that any other calendar application understands them.

## Input formats

| Format | Detect | Inspect | Convert | Notes |
| --- | --- | --- | --- | --- |
| iCalendar 2.0 (`text/calendar`) | Yes | Yes | to jCal / ICS copy | RFC 5545 structural subset |
| jCal (RFC 7265 subset) | JSON array | via verified ICS rendering | to ICS | Strict types and parameters |
| Purqiek Discovery Bundle `purqiek-discovery/1` | `schema` field | Yes | to ICS | Normative schema lives here |
| JSCalendar (RFC 8984) | — | — | — | Not implemented |

## Time semantics

| Kind | Example | Understood | Behavior |
| --- | --- | --- | --- |
| DATE | `VALUE=DATE:20260120` | Yes | All-day semantics; no time zone |
| Floating | `DTSTART:20260120T100000` | Yes | Wall-clock time; no UTC instant inferred |
| Zoned | `DTSTART;TZID=Europe/Berlin:...` | Yes | Wall time + TZID; VTIMEZONE presence checked |
| UTC | `DTSTART:20260120T090000Z` | Yes | Exact instant |
| Numeric offset | `DTSTART:20260120T090000+0200` | Preserved/understood | Non-RFC 5545 form; diagnostic emitted |
| Unknown | malformed value | Diagnostic | Never coerced |

## Properties and components

| Item | Understanding |
| --- | --- |
| VEVENT UID, SUMMARY, LOCATION, DESCRIPTION (presence), STATUS, SEQUENCE | Parsed |
| DTSTART, DTEND, DURATION | Parsed; DTEND/DURATION conflict diagnosed; default duration applied per kind |
| RECURRENCE-ID | Parsed for overrides; series/exception identity kept |
| RRULE | Validated; DAILY/WEEKLY expanded; other frequencies preserved with a diagnostic |
| RDATE, EXDATE | Parsed; period values not expanded |
| VALARM | Counted and preserved; no trigger evaluation |
| VTIMEZONE, STANDARD, DAYLIGHT | Presence, TZID and observance count; rules preserved, not evaluated |
| Unknown properties | Preserved verbatim; reported as preserved |
| X- properties | Preserved verbatim; reported as extension |
| Unknown components | Preserved verbatim; reported |
| VTODO, VJOURNAL, VFREEBUSY | Structural preservation only; no semantic inspection |

## Recurrence

Supported for expansion preview: `FREQ=DAILY|WEEKLY`, `INTERVAL`, `COUNT`,
`UNTIL`, `BYDAY` (including ordinals for weekly interpretation), `WKST`,
`RDATE`/`EXDATE`, overridden instances (RECURRENCE-ID), cancelled instances
(STATUS:CANCELLED), and all-day series. Limits: 1,000 instances and a 10-year
horizon per series. Monthly/yearly rules and other BY* parts are preserved and
reported as not expanded; they are never silently expanded incorrectly.

## Conversion

- ICS → jCal uses RFC 7265 typed values; parameters are preserved; lines are
  folded at 75 octets.
- jCal → ICS validates types, parameters and structure before serialization.
- Conversions that report information loss are blocked unless
  `--allow-lossy` (CLI) or the corresponding SDK option is set.
- Blocked conversions emit `CONVERSION_LOSSY_BLOCKED` and do not offer output
  as a converted calendar.
- Verification recomposes the output and compares structure; failure yields
  `BLOCKED`.
- Byte-exact original restore is always available for parsed ICS input.

## Discovery Bundle

- Schema `purqiek-discovery/1` only; other `purqiek-discovery/*` versions are
  blocked with a diagnostic.
- Referential integrity (resources, candidates, evidence, coverage, originals)
  is required before import.
- Original payload hashes are verified.
- Sensitive URLs (userinfo or credential-like query keys) are not copied into
  generated ICS.
- Candidates without safe time semantics or with duplicate UIDs are excluded
  with machine-readable reasons.
- Generated ICS is a new artifact carrying `X-PURQIEK-*` provenance; it is not
  the original file.

## Limits

5 MB input, 10,000 components, 16 nesting levels, 256,000 octets per line,
1,000 recurrence instances, 10-year expansion horizon, 12 MB bundle,
1,000 resources, 10,000 candidates or evidence entries, 100 embedded originals.

## Out of scope for v0.1.0

CalDAV, OAuth, cloud sync, IANA time zone database, DST expansion of VTIMEZONE
across occurrences, JSCalendar conversion, VTODO semantics, VALARM trigger
evaluation, and any server-side processing, telemetry or analytics.
