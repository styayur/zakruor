# Protocol assessment

The [implementation profile](../../engineering/time-semantics.md) and [jCal mapping](../../engineering/jcal.md) define the scope. The release gate remains open.

* [RFC 5545 §§3.3–3.8](https://www.rfc-editor.org/rfc/rfc5545#section-3.3) governs value domains, event and alarm constraints, inclusive UNTIL, explicit zone data, gaps, folds and recurrence identities. The core tests separate structural, semantic and within-scope results. A readable file can remain unverifiable. The 33 [independent instance comparisons](evidence/time-crosscheck.json) cover nine cases. Calendar days and elapsed hours diverge at DST. The additional gap probes compare effective instants without replacing wall values. A period ending 15 elapsed minutes before it starts must be rejected.
* [RFC 7265 §§3.2–3.6](https://www.rfc-editor.org/rfc/rfc7265#section-3.2) governs triples, typed arrays, GEO pairs, PERIOD pairs, structured RECUR and multiple property values. A non-default type supplies VALUE on return to ICS. The corpus includes Appendix B.1, alarms, offsets with seconds, binary and unknown properties. [Section 3.1](https://www.rfc-editor.org/rfc/rfc7265#section-3.1) calls for decoding non-binary encoded content. A downstream reader retaining Base64 as literal text changes the value.
* [RFC 6868 §3](https://www.rfc-editor.org/rfc/rfc6868#section-3) governs parameter newlines, carets and quotes. The typed fixture exercises CN and DELEGATED-TO arrays separately from TEXT escaping and folding. Unknown untyped properties can be preserved. Ambiguous lists and legacy shapes are rejected.

## Differential results

The [field comparator](evidence/jcal-crosscheck.json) checks 12 fixtures with ical.js 2.2.1 and Python icalendar 7.3.3. Its zero exit includes explicit reference decoding and named exceptions. The separate [unmodified comparison](evidence/strict-jcal.json) exits 1. Fifteen of 108 pair comparisons differ over four fixtures. Single BYDAY and BYMONTH values versus one-element arrays are allowed by [§3.6.10](https://www.rfc-editor.org/rfc/rfc7265#section-3.6.10). Those differences alone do not establish data loss.

The Python reader in a fresh process loses the custom TZID on a jCal-first read and returns only one of two RESOURCES. Loading the source ICS first can hide the zone problem. The typed fixture also exposes encoded DESCRIPTION, parameter newline, ENCODING and REQUEST-STATUS differences. Opening the returned ICS preserves the custom offset and both resources in the field checks.

[Biweekly 0.6.8](evidence/biweekly-jcal.json) read all 12 jCal inputs with matching event counts and no parser warnings. Three failed strict comparison on reserialization. In basic the local start changes from 09:00 to 08:00 even when Biweekly starts from ICS. The folded Unicode sample changes component ordering and newline representation. The typed reader loses PERIOD structure and returns strings for typed extension values. A reader discrepancy by itself does not establish which implementation is wrong. A downstream change to wall time, period or cardinality prevents a general interoperability claim.

## Boundaries

DAILY and WEEKLY preview support is limited to the documented filters and caps. MONTHLY and YEARLY event expansion, BYSETPOS and RANGE=THISANDFUTURE remain unsupported. Annual zone transitions are a separate restricted case. There is no leap-second table or system fallback. Opaque components and scheduling policy are outside the validated subset.
