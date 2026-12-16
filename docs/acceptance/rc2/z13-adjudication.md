# Z-13 adjudication

Status: **ADJUDICATED** for the RC2 feature surface. 110 raw differences across 14 fixtures and 11 reader pairs, 0 unclassified, 0 `ZAKRUOR_RFC_VIOLATION`, 0 `UNDETERMINED`.

The v1.0.0 ledger row Z-13 stays exactly as recorded at RC1. This document is the RC2 resolution and does not rewrite RC1 evidence.

## Scope

| Item | Value |
| --- | --- |
| Fixtures | 14 (`ics/timezone-custom`, `ics/basic`, `ics/utc-floating`, `ics/all-day`, `ics/recurring`, `ics/recurrences-overrides`, `ics/rdate-exdate`, `ics/valarm`, `ics/dst-boundary`, `ics/unicode-folded-defined`, `ics/unknown`, `jcal/typed`, `ics/recurrence-complex`, `ics/range-thisandfuture`) |
| SDK under test | `dist/index.js` of this branch, SHA-256 recorded in the evidence file |
| Reader 1 | ical.js 2.2.1 |
| Reader 2 | Python icalendar 7.3.3, one fresh process per fixture |
| Reader 3 | Java Biweekly 0.6.8 with vinnie 2.0.2 and jackson-core 2.23.0, SHA-256-pinned jars |
| Pair comparisons | 11, including reader-against-reader pairs |
| Node | v26.14.0 |

## Method

- Every fixture is converted forward to jCal and back to iCalendar by the SDK. The SDK jCal, the source ICS and the rendered ICS are handed to each reader unchanged.
- Comparison is raw: both sides are parsed as JSON and compared by JSON pointer. There is no field allowlist, no normalization pass and no canonicalization step.
- The Python probe reads jCal **before** any ICS in a fresh process. Reading the ICS first registers the fixture's `VTIMEZONE` in the reader and masks a difference that otherwise appears.
- Biweekly reads both the SDK jCal and the source ICS, so a reader that disagrees with itself is visible.
- Each difference must match a verdict in `tools/z13-verdicts.mjs`. A verdict names a fixture, a reader pair, a JSON-pointer path pattern, a category, an RFC clause and a reason. There is no catch-all verdict: every entry is bound to a fixture and a pair. The tool exits non-zero while any difference is unclassified.

## Result

| Category | Differences |
| --- | --- |
| `ZAKRUOR_RFC_VIOLATION` | 0 |
| `RFC_EQUIVALENT` | 75 |
| `THIRD_PARTY_NONCONFORMING` | 23 |
| `THIRD_PARTY_INCOMPLETE` | 12 |
| `UNDETERMINED` | 0 |

| Pair | Differences |
| --- | --- |
| `sdkJcal/javaJcal` | 26 |
| `sdkJcal/pythonSource` | 22 |
| `sdkJcal/pythonJcal` | 20 |
| `icalJsSource/pythonSource` | 20 |
| `javaJcal/javaIcs` | 12 |
| `pythonJcal/pythonRendered` | 4 |
| `sdkJcal/icalJsSource` | 2 |
| `icalJsSource/icalJsRendered` | 2 |
| `pythonSource/pythonRendered` | 2 |
| `sdkJcal/icalJsJcal` | 0 |
| `icalJsJcal/icalJsRendered` | 0 |

| Fixture | Differences |
| --- | --- |
| `jcal/typed.ics` | 42 |
| `ics/unicode-folded-defined.ics` | 21 |
| `ics/recurrence-complex.ics` | 18 |
| `ics/basic.ics` | 13 |
| `ics/dst-boundary.ics` | 12 |
| `ics/timezone-custom.ics` | 4 |
| the other eight fixtures | 0 |

Biweekly reported no warnings on either path for any fixture.

## The RC2 fixtures

- `ics/recurrence-complex.ics` exercises MONTHLY and YEARLY rules with BYSETPOS, BYDAY ordinals, BYMONTHDAY, BYWEEKNO, BYYEARDAY, EXDATE, RDATE, a leap-day series and a floating MONTHLY series. Its only differences are the single-valued rule-part form shared by Python icalendar and are classified by `RECUR-COMPLEX-SINGLE-VALUE-FORM`.
- `ics/range-thisandfuture.ics` exercises a `RECURRENCE-ID;RANGE=THISANDFUTURE` override round-tripping through jCal. It produces zero differences against all three readers.

## The three symptoms recorded at RC1

| RC1 symptom | Verdict | Root cause |
| --- | --- | --- |
| "Offsets can become floating" | `TZID-DROPPED-ON-JCAL-READ` (4) | `vDatetime.from_jcal` localizes through `tzp.localize`, which returns `dt.replace(tzinfo=None)` for a TZID it cannot resolve; `Parameters.update_tzid_from` then deletes the `TZID` parameter. A zoned wall time becomes floating, which is a different meaning. The same reader keeps `TZID` on the ICS path. |
| "A second resource can disappear downstream" | `RESOURCES-NOT-SPLIT-ON-ICS-READ` (4), `RESOURCES-SECOND-VALUE-DROPPED-ON-JCAL-READ` (1), `RESOURCES-READERS-DISAGREE` (1) | `prop/text.py` `from_jcal` reads `jcal_property[3]` only, so the second value of a multi-valued property is dropped; `from_ical` keeps `Table,Chairs` as one TEXT value instead of splitting the comma-separated list. |
| "Also observed encoded text differences" | `BASE64-ON-TEXT-KEPT-BY-READER` (6), `BASE64-ON-TEXT-NORMALIZED-ON-OUTPUT` (4), `ENCODING-PARAMETER-ON-BINARY` (3) | The fixture carries `ENCODING=BASE64` on a TEXT value. RFC 7265 3.1 requires removing the parameter and decoding; ical.js and Python icalendar keep both. On the binary property, Python icalendar drops an `ENCODING` parameter that RFC 7265 3.5 permits and RFC 5545 3.3.1 requires again on the way back to iCalendar. |

## Verdict catalogue

| ID | Category | RFC | Count |
| --- | --- | --- | --- |
| `RECUR-SINGLE-VALUE-FORM` | `RFC_EQUIVALENT` | RFC 7265 3.6.10 | 24 |
| `RECUR-COMPLEX-SINGLE-VALUE-FORM` | `RFC_EQUIVALENT` | RFC 7265 3.6.10 | 18 |
| `COMPONENT-ORDER` | `RFC_EQUIVALENT` | RFC 7265 3.3 | 20 |
| `BASE64-ON-TEXT-KEPT-BY-READER` | `THIRD_PARTY_NONCONFORMING` | RFC 7265 3.1 | 6 |
| `REQUEST-STATUS-ESCAPED-SEMICOLON` | `THIRD_PARTY_NONCONFORMING` | RFC 5545 3.8.8.3, 3.3.11 | 6 |
| `RESOURCES-NOT-SPLIT-ON-ICS-READ` | `THIRD_PARTY_INCOMPLETE` | RFC 5545 3.8.1.10; RFC 7265 3.4 | 4 |
| `TZID-DROPPED-ON-JCAL-READ` | `THIRD_PARTY_NONCONFORMING` | RFC 5545 3.2.19, 3.3.5; RFC 7265 3.5 | 4 |
| `BASE64-ON-TEXT-NORMALIZED-ON-OUTPUT` | `RFC_EQUIVALENT` | RFC 5545 3.2.7; RFC 7265 3.1 | 4 |
| `PARAMETER-LINE-BREAK-FORM` | `RFC_EQUIVALENT` | RFC 6868 3 | 4 |
| `PERIOD-LOST-ON-JCAL-READ` | `THIRD_PARTY_INCOMPLETE` | RFC 7265 3.6.9, 3.4 | 3 |
| `PERIOD-READERS-DISAGREE` | `THIRD_PARTY_INCOMPLETE` | RFC 7265 3.6.9 | 3 |
| `ENCODING-PARAMETER-ON-BINARY` | `RFC_EQUIVALENT` | RFC 7265 3.5, 3.6.1; RFC 5545 3.3.1 | 3 |
| `TEXT-LINE-BREAK-FORM` | `RFC_EQUIVALENT` | RFC 5545 3.3.11; RFC 7265 3.1 | 2 |
| `BOOLEAN-AS-STRING` | `THIRD_PARTY_NONCONFORMING` | RFC 7265 3.6.2 | 2 |
| `FLOAT-AS-STRING` | `THIRD_PARTY_NONCONFORMING` | RFC 7265 3.6.7 | 2 |
| `BIWEEKLY-ZONED-WALL-TIME-SHIFT` | `THIRD_PARTY_NONCONFORMING` | RFC 5545 3.3.5 | 1 |
| `RESOURCES-SECOND-VALUE-DROPPED-ON-JCAL-READ` | `THIRD_PARTY_INCOMPLETE` | RFC 7265 3.4 | 1 |
| `RESOURCES-READERS-DISAGREE` | `THIRD_PARTY_INCOMPLETE` | RFC 5545 3.8.1.10; RFC 7265 3.4 | 1 |
| `TIME-BASIC-FORMAT` | `THIRD_PARTY_NONCONFORMING` | RFC 7265 3.6.12 | 1 |
| `UTC-OFFSET-BASIC-FORMAT` | `THIRD_PARTY_NONCONFORMING` | RFC 7265 3.6.14 | 1 |

The reason text for each verdict is in `tools/z13-verdicts.mjs` and is copied into every difference entry of the evidence file.

## Why no Zakruor violation was found

- For all 14 fixtures, ical.js parses the SDK jCal and the SDK rendered ICS back to a jCal string that is byte-identical to the SDK's own jCal (`sdkJcal/icalJsJcal` and `icalJsJcal/icalJsRendered` produce zero differences).
- Every remaining difference is traced either to a named function in a third-party library or to a representation the RFC explicitly permits.
- The one case where a reader changes a value rather than a representation is Biweekly's `DTSTART;TZID=America/New_York:20240310T090000`. The fixture's own `VTIMEZONE` puts the DAYLIGHT transition at 02:00 on the second Sunday of March, which is 2024-03-10, so the offset at 09:00 is -04:00 and the instant is 13:00Z. Biweekly writes `2024-03-10T08:00:00` while keeping `tzid=America/New_York`, which is 12:00Z. ical.js and Python icalendar both read 09:00.

## Limits

- The verdict table was authored by the same engineer who wrote the SDK. Completeness is machine-enforced; independence of judgement is not.
- The covered surface is the RC2 feature set: MONTHLY and YEARLY rules with BYSETPOS, ordinal BYDAY, BYMONTHDAY, BYWEEKNO and BYYEARDAY enter through `ics/recurrence-complex.ics`, and `RANGE=THISANDFUTURE` enters through `ics/range-thisandfuture.ics`. RDATE PERIOD completeness is covered by the `jcal/typed.ics` period entries and VTIMEZONE/DST by the existing timezone fixtures. The adjudication must be re-run before any stable interoperability claim.
- This is not a general RFC conformance certification.
- The run uses the branch build `dist/index.js`, not an installed package. The RC1 evidence used an installed SDK; a release check must do the same.

## Reproduce

```bash
npm ci
npm run build:sdk
# Stage biweekly-0.6.8.jar, vinnie-2.0.2.jar and jackson-core-2.23.0.jar into
# test-results/biweekly/. The tool verifies each SHA-256 and refuses to run otherwise.
node tools/z13-adjudicate.mjs
```

The tool needs a JVM (`javac`, `java`) and a Python with `icalendar` importable; `.venv` is used when present.

## Evidence

- `docs/acceptance/rc2/evidence/z13-adjudication.json`, SHA-256 `9c459a9439674f3da9f5394fff9ce5c4b0bd29b0fc38cb0472c155edffa63e00`
- The file holds, per fixture: source SHA-256, SDK jCal and rendered ICS SHA-256, the raw JSON of all nine reader results with their SHA-256, the Biweekly warnings, every difference with its JSON pointer and both sides, and the verdict id, category, RFC clause and reason.
