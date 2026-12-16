# jCal conversion and compatibility

## Wire shape and migration

The SDK accepts either a single calendar or a nonempty stream. Output from `convertCalendar(input, { to: "jcal" })` remains a JSON array of calendars, including for one object. For an API that takes exactly one calendar, parse the JSON, check that the array length is one, then supply its first item. The calendar, every event, and every child component has the same three fields. These are the lowercase component name, the properties array and the children array. A leaf has an empty children array. See [RFC 7265 §§3.2–3.5](https://www.rfc-editor.org/rfc/rfc7265#section-3.2).

Generation before this change used inline child components and omitted the children field for leaves. A legacy array is rejected with `JCAL_LEGACY_SHAPE`. Keep the old file for reference and regenerate jCal from the original ICS. If the original is unavailable, manual review is required. Legacy strings may already be escaped or encoded, so changing brackets alone can corrupt values.

## Supported mapping

- Each value of CATEGORIES, RESOURCES, RDATE, EXDATE and FREEBUSY gets its own property-array element. GEO, REQUEST-STATUS and PERIOD each use one structured value. RECUR uses a structured object. Valid rule parts can be serialized even when actual recurrence expansion is unavailable.
- Complete DATE, DATE-TIME and TIME representations retain their original local, zoned or UTC semantics. UTC-OFFSET seconds, when present, are colon-separated. The adapter also covers DURATION, BOOLEAN, INTEGER, FLOAT, URI, CAL-ADDRESS and TEXT. URI validation checks the scheme, escapes and basic lexical safety. No URI is dereferenced.
- The property type replaces the VALUE parameter. On return to ICS a non-default, known type is explicit. Parameters accept strings or arrays. TEXT escaping and [RFC 6868 parameter encoding](https://www.rfc-editor.org/rfc/rfc6868#section-3) use distinct rules. Folded output lines are limited to 75 UTF-8 octets including continuation whitespace.
- BINARY retains validated base64. The serializer supplies ENCODING=BASE64 on BINARY. Non-binary base64 is decoded as strict UTF-8 before value conversion under [RFC 7265 §3.1](https://www.rfc-editor.org/rfc/rfc7265#section-3.1).
- Unrecognized properties without VALUE keep their unprocessed content with the type `unknown`. No implicit TEXT escaping is applied. Unrecognized value types, ambiguous lists, repeated parameter names, duplicate JSON keys, unsupported recurrence extensions and decimal values that would round in JSON are blocked. The adapter does not establish semantic validity of a whole calendar. Cross-format conversions also use calendar validation and a typed round-trip comparison.

## Evidence and independent readers

Run `npm test -- tests/jcal.test.ts tests/convert.test.ts`, then `npm run build` and `node tools/jcal-crosscheck.mjs` with Python icalendar 7.3.3. The fixture `fixtures/jcal/rfc7265-b1.json` exercises [Appendix B.1.2](https://www.rfc-editor.org/rfc/rfc7265#appendix-B.1.2). Its DATE maps to an explicit VALUE=DATE. The typed corpus uses the normative [§3.6.9 PERIOD pair](https://www.rfc-editor.org/rfc/rfc7265#section-3.6.9) even though one appendix illustration uses a slash-delimited string. `fixtures/jcal/basic.json` was regenerated from `fixtures/ics/basic.ics` with ical.js.

The differential tool compares both directions with ical.js and independently reads the original ICS, jCal and returned ICS with Python. It writes per-fixture digests and field differences to `test-results/jcal-crosscheck.json`. It fails on unexpected differences and reports the following reader-specific incompatibilities separately.

- ical.js 2.2.1 and Python icalendar 7.3.3 keep the source base64 string on an encoded DESCRIPTION. The tool decodes that reference with Node's base64 implementation for the typed comparison and checks the converted UTF-8 data.
- In icalendar 7.3.3 a jCal-first read of the Custom/Office fixture loses the custom TZID. Loading ICS first can hide this difference by registering the zone. The independent ICS reads must retain both the wall times and the +09:00 offset.
- In the typed fixture the same Python jCal reader returns only the first RESOURCES value. Both ICS reads must retain both resources. ical.js also checks the complete jCal property.

These observations limit claims of downstream interoperability, even when the script exits successfully.
