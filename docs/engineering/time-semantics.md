# Temporal semantics and validation

## What validation establishes

`validateCalendar` reports `structure`, `semantics`, and `conformance` separately. The legacy `valid` flag means the recovered structure is usable and the checks in this implementation found no errors. An unknown extension can therefore yield `valid: true` alongside `conformance: "UNVERIFIABLE"`. Consumers requiring a verified subset must inspect `conformance`. A conversion can also be blocked if it requires a rule unavailable to the validator.

| Result | Interpretation |
| --- | --- |
| `structure` | Raw recovery, root type, component placement and nesting |
| `semantics` | Declared checks passed, failed or cannot assess the recovered model |
| `conformance` | `VALID_WITHIN_SCOPE`, `INVALID` or `UNVERIFIABLE`. There is no blanket RFC compliance verdict. |
| `preserved`, `unsupported`, `unverifiable` | Distinct diagnostic codes, with paths and details in `diagnostics` |

Checks cover VCALENDAR headers, VEVENT cardinalities, UID, UTC DTSTAMP, METHOD-dependent DTSTART, value forms, status, positive duration, exclusive end, recurrence grammar and identity. They cover VALARM action-specific fields, trigger types, anchors and repeat pairs. The library does not execute alarms or validate iTIP scheduling policy. VTODO, VFREEBUSY and VJOURNAL remain structural. See [RFC 5545 sections 3.4–3.6](https://www.rfc-editor.org/rfc/rfc5545#section-3.4).

## Time and zone decisions

Calendar arithmetic uses Gregorian years 0001–9999. DATE carries no clock. Floating values stay floating. The SDK preserves numeric-offset input for inspection and reports it as an invalid ICS DATE-TIME. UTC DATE-TIME requires seconds. The validator rejects impossible UTC leap-second positions and retains plausible second 60 values as unverifiable. There is no leap-second table. See [RFC 5545 section 3.3.5](https://www.rfc-editor.org/rfc/rfc5545#section-3.3.5) and [RFC 3339 section 5.7](https://www.rfc-editor.org/rfc/rfc3339#section-5.7).

Each VCALENDAR supplies its own VTIMEZONE definitions. The engine indexes them before resolving references, including forward references. It checks unique TZID, required STANDARD or DAYLIGHT data, local DTSTART and RDATE, signed offsets with optional seconds, TZNAME and RRULE syntax. The supplied definitions are the sole source of offsets. A system time zone, host locale or matching IANA name cannot fill gaps. The engine keeps zoned values in local form and uses explicit offsets internally to compare UNTIL or compute elapsed spans. No inferred UTC instant appears on a zoned event.

The supported observances include fixed transitions, explicit RDATE transitions and annual rules with one BYMONTH and a single day of month or ordinal weekday (first through fifth from either end). STANDARD and DAYLIGHT TZNAME values are reported per timezone. A UTC UNTIL must identify an actual final transition. Unsupported rules, absent definitions, times before the first onset, ambiguous transition tables and missing coverage prevent calculations. A referenced definition that cannot be verified blocks generated ICS. There are at most 256 explicit transition points and 32 annual rules per computable zone. Onsets closer than 48 hours are outside this calculation profile. See [RFC 5545 section 3.6.5](https://www.rfc-editor.org/rfc/rfc5545#section-3.6.5).

Explicit local times in a gap use the previous offset. Explicit repeated times select the first occurrence. A computed end that would require identifying a second pass through a fold blocks the preview. Days and weeks advance on the calendar before exact hours, minutes and seconds are applied. A series with DTEND inherits the original exact span. A series with DURATION retains its nominal and precise parts. The original `duration` string on a semantic event is authoritative. `durationSeconds` is omitted for nominal zoned spans. See [duration arithmetic](https://www.rfc-editor.org/rfc/rfc5545#section-3.3.6) and [recurrence duration](https://www.rfc-editor.org/rfc/rfc5545#section-3.8.5.3).

## Recurrence preview

Supported frequencies are DAILY, WEEKLY, MONTHLY and YEARLY. Rules can use positive INTERVAL, COUNT or an inclusive UNTIL, WKST, and the BY parts BYMONTH, BYWEEKNO, BYYEARDAY, BYMONTHDAY, BYDAY (including positive and negative ordinals within a month or year) and BYSETPOS. BY filters apply in that order, BYSETPOS last, over the whole interval period before COUNT. Invalid dates such as 29 February in a non-leap year are ignored without consuming COUNT. DTSTART counts once and must satisfy the rule. A generated local time that falls inside a gap is skipped before counting. RDATE includes DTSTART/DTEND and DTSTART/DURATION PERIOD values, each keeping its own duration. EXDATE takes precedence. The series key scopes a UID to its calendar, then applies an override by its original recurrence identity. A moved or cancelled instance replaces its original exactly once. A `RANGE=THISANDFUTURE` override shifts original instances by the same difference, keeping their identities, master exclusions and separate overrides, or cancels the tail when its status is CANCELLED; multiple moving range overrides apply in order, and an override EXDATE excludes an instance from its own tail.

The engine declines mixed-domain comparisons, conflicting masters or overrides, conflicting PERIOD ends, unsupported BY parts, sub-daily frequencies, time-of-day BY parts (BYHOUR, BYMINUTE, BYSECOND), and range overrides whose combination cannot be represented without inventing data (for example a cancelled range following a moved range). Unsupported rules remain available in the original tree. YEARLY observance rules for VTIMEZONE are a separate, limited calculation. See [RFC 5545 section 3.3.10](https://www.rfc-editor.org/rfc/rfc5545#section-3.3.10) and [section 3.8.5](https://www.rfc-editor.org/rfc/rfc5545#section-3.8.5).

A preview evaluates up to ten years and retains up to 1,000 instances per series. `maxInstances` may lower the cap to zero. `total` counts retained instances after deduplication, exceptions and the cap. The view shows up to ten rows. `truncated` distinguishes reaching the end from stopping early. More than 8,192 explicit RDATE and EXDATE values in one event, or more than 100,000 candidate steps across a document, yields a diagnostic and no partial preview of the affected series.

## Reproduction and independent evidence

Run `npm test` for `tests/time-integrity.test.ts` and `tests/recurrence-integrity.test.ts`. The latter compares weekly schedules with the ical.js iterator using seed `0x55457265`. The source fixtures include both the original folded Unicode calendar with a missing TZID definition and a complete counterpart. The added Shanghai STANDARD onset uses the 1991-09-15 change from +0900 to +0800, checked against Python zoneinfo. The synthetic Eastern fixture has a custom TZID and explicit observances.

With Python icalendar and python-dateutil installed, run `npm run build:sdk`, then `node tools/time-crosscheck.mjs`. The script compares UTC and local starts and ends from the built SDK with Python calendar parsing and dateutil recurrence sets. It checks weekday order, week start, extra dates, exclusions, a spring transition, inherited and nominal durations, inclusive UNTIL and a repeated autumn hour. The reference distinguishes PT24H from P1D before Python timedelta normalization. The JSON output includes the independent library versions and every matched pair.

Recurrence expansion across DAILY, WEEKLY, MONTHLY and YEARLY is verified with `npm run test:recurrence`, which expands every rule in `fixtures/recurrence/rules.json` with the built SDK, Python dateutil and ical.js, then diffs instance by instance. Any difference without an adjudicated verdict in `tools/recurrence-verdicts.mjs` fails the gate; no difference is silently ignored.
