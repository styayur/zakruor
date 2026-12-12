# Baseline findings

Rows describe reproducible baseline observations. The code paths are in the engineering audit. Each row retains one status throughout review.

| ID | Status | Baseline probe or source evidence |
| --- | --- | --- |
| Z-01 | CONFIRMED | ICAL.parse of basic.ics returns a standard component rejected by parseJcal. GEO fails, RRULE becomes text. |
| Z-02 | CONFIRMED | A VEVENT missing required properties with STATUS bogus passes validation. |
| Z-03 | CONFIRMED | +9960 and P2W3D parse. Adding one day to 00010101 returns 1901. |
| Z-04 | CONFIRMED | WEEKLY with COUNT=1 and FR,MO yields Jan 5 instead of Jan 1 2024. Reversing tokens changes output. |
| Z-05 | CONFIRMED | Prefix basic.ics with EF BB BF. EXACT reports 719 bytes while the SDK emits 716. |
| Z-06 | CONFIRMED | Import valid-bundle.json with no options. LOSSY returns 1378 writable bytes. |
| Z-07 | CONFIRMED | Move VTIMEZONE after VEVENT in timezone-custom.ics. Inspection reports a missing definition. |
| Z-08 | CONFIRMED | parseRaw splits every physical line before enforcing any count bound. Invalid parameters without equals are accepted. |
| Z-09 | CONFIRMED | cli.ts parses -o as a boolean and compares the source hash twice in roundtrip. |
| Z-10 | CONFIRMED | A CRLF in a legacy jCal text value is serialized as another property. |
| Z-11 | CONFIRMED | Duplicate coverage[0] in valid-bundle.json. The importer still reports ok. |
| Z-12 | CONFIRMED | GitHub alert 1, js/file-system-race, tools/secret-scan.mjs line 31. |
