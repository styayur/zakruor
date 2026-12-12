# RC2 functional plan — Zakruor

| Item | Value |
| --- | --- |
| RC1 baseline | `a889311e56ef32f8c854825dfedbf611fef59a23` |
| RC2 branch | `qoder/rc2-zakruor` |
| Package version | 0.1.0 (unchanged; RC2 is a feature-complete candidate, not a stable release) |
| Companion repository | Purqiek, branch `qoder/rc2-purqiek`, baseline `9ffe759f555a0e6209719409a5dbaf79a5b43007` |

Priority order for every decision in this plan: functional correctness, protocol compatibility, data integrity, security, user experience, performance. Performance work is deferred to v1.0.0 final stabilization: no algorithm restructuring for benchmarks, no raised resource limits, no removed integrity checks.

## 1. Current feature matrix at RC1

Verified in this revision by `npm run typecheck`, `npm test` (178 tests, 10 files) and `npm run build:sdk`.

| Area | State at RC1 |
| --- | --- |
| Raw parsing | Bounded: bytes, physical lines, unfolded strings, properties, parameters, nesting depth. |
| Components | VCALENDAR, VEVENT, VTODO, VJOURNAL, VFREEBUSY, VTIMEZONE, STANDARD, DAYLIGHT, VALARM. Only VEVENT has semantic inspection. |
| Time semantics | DATE, FLOATING, ZONED, UTC understood; numeric offset diagnosed as non-RFC; unknown never coerced. No UTC instant is inferred for floating or zoned values. |
| Recurrence expansion | `FREQ=DAILY` and `FREQ=WEEKLY` with INTERVAL, COUNT, UNTIL, BYMONTH, BYMONTHDAY, non-ordinal BYDAY, WKST, RDATE, EXDATE, RDATE PERIOD and RECURRENCE-ID overrides. DST gaps are skipped and never counted. Limits: 1,000 instances, 10-year horizon, work budget. |
| Not expanded | MONTHLY, YEARLY, BYSETPOS, BYYEARDAY, BYWEEKNO, BYHOUR, BYMINUTE, BYSECOND, SECONDLY, MINUTELY, HOURLY, `RANGE=THISANDFUTURE`. Each is reported as PRESERVED, never silently mis-expanded. |
| VTIMEZONE | STANDARD and DAYLIGHT with DTSTART, TZOFFSETFROM, TZOFFSETTO, optional RDATE and an optional RRULE restricted to YEARLY, INTERVAL=1, no COUNT, one BYMONTH and at most one BYMONTHDAY or one ordinal BYDAY in -4..4. Gaps and folds are resolved from the supplied definition only. TZNAME is parsed and preserved but not surfaced. |
| Conversion | ICS to jCal and back with EXACT, NORMALIZED, PRESERVED, LOSSY and BLOCKED statuses. `restoreOriginal` returns original bytes only. |
| Discovery Bundle | `purqiek-discovery/1` import with referential integrity, digest verification and lossy blocking. |
| Surfaces | SDK, CLI, static web playground. All local-only. |
| Independent verification | `tools/strict-jcal.mjs`, `tools/jcal-crosscheck.mjs`, `tools/time-crosscheck.mjs`, `tools/crosscheck.mjs`, `tools/biweekly-jcal.mjs`, `tools/z13-adjudicate.mjs`. |

## 2. Completed capabilities carried into RC2

- Bounded raw layer and defensive originals with SHA-256 identity.
- Honest capability reporting: `PRESERVED` is never described as `UNDERSTOOD`.
- Time semantics that never coerce floating or zoned values into UTC instants.
- Z-13 adjudication: 110 raw differences over 14 fixtures are classified with an RFC clause each, with zero Zakruor violations, zero undetermined differences and zero unclassified differences. See [the adjudication](../acceptance/rc2/z13-adjudication.md).

## 3. Missing capabilities that RC2 must add

| ID | Capability | Why it is missing today | Status |
| --- | --- | --- | --- |
| Z-RC2-01 | MONTHLY expansion | `expandRecurrence` refuses any frequency other than DAILY or WEEKLY. | DONE |
| Z-RC2-02 | YEARLY expansion, including BYYEARDAY, BYWEEKNO, ISO week numbering against WKST and leap years | Same refusal; `parseRruleParts` reports these parts as unsupported. | DONE |
| Z-RC2-03 | BYSETPOS applied after the other BY parts | No position selection exists. | DONE |
| Z-RC2-04 | RDATE PERIOD completeness for both DTSTART/DTEND and DTSTART/DURATION, keeping each period's own duration | Periods are parsed and used for instance ends, but the guarantee is not stated by tests for every form. | DONE |
| Z-RC2-05 | `RANGE=THISANDFUTURE` overrides | `expandRecurrence` returns unavailable when any override carries RANGE. | DONE |
| Z-RC2-06 | VTIMEZONE and DST completeness, including TZNAME reporting and the full observance surface | Observance RRULEs are restricted to a narrow annual shape and TZNAME is not reported. | DONE |
| Z-RC2-07 | Z-13 adjudication extended to the RC2 surface | The current adjudication covers the RC1 feature set only. | DONE |

## 4. New RC2 features and their design constraints

### Recurrence period model

The RC1 algorithm generates a stream of candidate days and filters them with `matchesDay`. That cannot express BYSETPOS, ordinal BYDAY or week numbering. RC2 introduces an interval-based generator for MONTHLY and YEARLY:

1. The interval base is the frequency's own occurrence: DTSTART's day of month for MONTHLY, DTSTART's month and day for YEARLY.
2. BY parts are applied in the RFC 5545 3.3.10 order: BYMONTH, BYWEEKNO, BYYEARDAY, BYMONTHDAY, BYDAY, then BYSETPOS.
3. Expand and limit behavior follows the RFC table, including Note 1 and Note 2 for BYDAY.
4. An ordinal BYDAY counts within the month when BYMONTH is present on a YEARLY rule, and within the year otherwise.
5. Invalid dates such as 30 February and nonexistent local times are ignored and are never counted, as required by RFC 5545 3.3.10.
6. BYSETPOS selects positions from the interval's already filtered and already sorted set. It is never applied before the other BY parts.
7. Months and years are iterated as calendar periods. Adding 30 days is never used to simulate a month.
8. DTSTART must be a member of the first interval's set. An unsynchronized DTSTART makes the recurrence set undefined and the expansion stays unavailable.

### RANGE=THISANDFUTURE

A range override changes the series from its RECURRENCE-ID onward. RC2 must apply the start offset and any duration change to the affected instances, keep multiple range overrides in order, honour CANCELLED and EXDATE inside the range, and refuse combinations that cannot be represented without inventing data. Raw data is preserved in every refusal.

### Data contract

No breaking change. `purqiek-discovery/1` stays importable and its meaning is unchanged. New diagnostic codes and new `understood` capability strings are additive. A new schema identifier requires an ADR and is not planned.

## 5. Dependencies

| Dependency | Use |
| --- | --- |
| Python `icalendar` and `dateutil` in `.venv` | Independent recurrence and zone verification. |
| ical.js 2.2.1 | Independent Node reader. |
| Java Biweekly 0.6.8 with vinnie 2.0.2 and jackson-core 2.23.0 | Independent JVM reader, SHA-256-pinned jars. |
| Purqiek RC2 | Joint acceptance input: a real cross-origin capture and a complex recurrence calendar. |

## 6. Compatibility risks

| Risk | Assessment |
| --- | --- |
| Recurrences that were `expandable: false` become expandable | Intended. Inspection output and `RECURRENCE_NOT_EXPANDED` diagnostics change. Conversion, bundle import and originals are unaffected because expansion is only used by inspection. |
| Third-party readers disagree with RFC-correct output | Z-13 shows this already happens. RFC output is never weakened to match a defective reader; the difference is recorded with a verdict. |
| Ordinal BYDAY scope on a YEARLY rule | RFC 5545 3.3.10 contains a self-contradictory sentence about BYMONTH. RC2 uses the month scope when BYMONTH is present and the year scope otherwise, and records the choice. |
| WEEKLY and BYWEEKNO against a non-Monday WKST | Week numbering changes with WKST. RC2 implements the "first week with at least four days" rule against the declared WKST and never assumes ISO 8601. |
| Resource limits | Unchanged. RC2 must not raise instance, horizon or work limits to make a rule expand. |

## 7. Acceptance

| Gate | Method |
| --- | --- |
| Unit and integrity tests | Vitest fixtures for every listed rule part, including negative and boundary cases. |
| Independent recurrence verification | Python `dateutil` and ical.js instance-by-instance comparison for the new frequencies and BYSETPOS. |
| Independent protocol verification | `tools/z13-adjudicate.mjs` re-run over the extended fixture set; zero unclassified differences. |
| Type and build | `npm run typecheck`, `npm test`, `npm run build`. |
| Joint interoperability | A real Purqiek capture imported by the SDK, expanded, exported to ICS and re-read by an independent parser. |
| Not automatable | Anything requiring a human judgement is recorded as NOT_TESTED rather than assumed. |

## 8. RC2 delivery status

All Phase A items (Z-RC2-01 through Z-RC2-07) are implemented. Gates executed in this revision:

| Gate | Result | Evidence |
| --- | --- | --- |
| `npm run typecheck` | PASS (root + web app) | — |
| `npm test` | PASS, 195 tests, 10 files | — |
| `npm run build:sdk` | PASS | `dist/index.js` |
| `npm run test:recurrence` | PASS; every rule in `fixtures/recurrence/rules.json` expanded and diffed instance-by-instance against Python dateutil and ical.js, zero unadjudicated differences | `docs/acceptance/rc2/evidence/recurrence-crosscheck.json` |
| `node tools/z13-adjudicate.mjs` | PASS; 110 raw differences over 14 fixtures, 0 unclassified | `docs/acceptance/rc2/evidence/z13-adjudication.json` |
