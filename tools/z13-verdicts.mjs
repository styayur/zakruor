// Verdicts for every raw difference reported by tools/z13-adjudicate.mjs.
// A verdict applies to a fixture, an optional reader pair and a JSON-pointer path pattern.
// `fixture` and `pair` accept a string or a RegExp; `path` is always a RegExp.
// Categories follow the RC2 task: an unresolved difference is a tool failure.
export const CATEGORIES = [
  "ZAKRUOR_RFC_VIOLATION",
  "RFC_EQUIVALENT",
  "THIRD_PARTY_NONCONFORMING",
  "THIRD_PARTY_INCOMPLETE",
  "UNDETERMINED",
];

export const VERDICTS = [
  {
    id: "RECUR-SINGLE-VALUE-FORM",
    fixture: /^ics\/(basic|dst-boundary)\.ics$/,
    pair: /^(sdkJcal\/pythonSource|icalJsSource\/pythonSource|sdkJcal\/pythonJcal)$/,
    path: /\/3\/(bymonth|byday)$/,
    category: "RFC_EQUIVALENT",
    rfc: "RFC 7265 3.6.10",
    reason:
      "A single-valued rule part may be a bare number/string or an array with one element, and a jCal parser MUST understand both. Zakruor and ical.js emit the scalar form; Python icalendar emits the one-element array form.",
  },
  {
    id: "RECUR-COMPLEX-SINGLE-VALUE-FORM",
    fixture: "ics/recurrence-complex.ics",
    pair: /^(sdkJcal\/pythonSource|icalJsSource\/pythonSource|sdkJcal\/pythonJcal)$/,
    path: /\/3\/(bysetpos|bymonthday|byday|byweekno)$/,
    category: "RFC_EQUIVALENT",
    rfc: "RFC 7265 3.6.10",
    reason:
      "RFC 7265 3.6.10 permits a single-valued numeric rule part to be a bare number or a one-element array, and permits a single-valued byday to be a bare string or a one-element array; a jCal parser MUST understand both. Zakruor and ical.js emit the scalar form; Python icalendar emits the one-element array form.",
  },
  {
    id: "TZID-DROPPED-ON-JCAL-READ",
    fixture: "ics/timezone-custom.ics",
    pair: /^(sdkJcal\/pythonJcal|pythonJcal\/pythonRendered)$/,
    path: /\/tzid$/,
    category: "THIRD_PARTY_NONCONFORMING",
    rfc: "RFC 5545 3.2.19, 3.3.5; RFC 7265 3.5",
    reason:
      "icalendar.prop.dt.datetime.vDatetime.from_jcal localizes with tzp.localize(dt, params.tzid); for an unresolvable TZID tzp.localize returns dt.replace(tzinfo=None), and Parameters.update_tzid_from then deletes the TZID parameter. A zoned wall time silently becomes floating, which changes its meaning. The same reader keeps TZID on the ICS path, which is why the probe reads jCal first in a fresh process.",
  },
  {
    id: "BIWEEKLY-ZONED-WALL-TIME-SHIFT",
    fixture: "ics/basic.ics",
    pair: "sdkJcal/javaJcal",
    path: /^\/2\/1\/1\/2\/3$/,
    category: "THIRD_PARTY_NONCONFORMING",
    rfc: "RFC 5545 3.3.5",
    reason:
      "DTSTART;TZID=America/New_York:20240310T090000 falls after the 2024-03-10 02:00 DAYLIGHT transition (second Sunday of March) declared by the fixture's own VTIMEZONE, so the offset is -04:00 and the instant is 13:00Z. Biweekly writes 2024-03-10T08:00:00 while keeping tzid America/New_York, i.e. 12:00Z, a different instant. ical.js and Python icalendar both read 09:00. Form #3 of RFC 5545 3.3.5 fixes the value as local time in the named zone.",
  },
  {
    id: "COMPONENT-ORDER",
    fixture: "ics/unicode-folded-defined.ics",
    pair: "sdkJcal/javaJcal",
    path: /^\/2\/[01]\//,
    category: "RFC_EQUIVALENT",
    rfc: "RFC 7265 3.3",
    reason:
      "Biweekly writes the vtimezone sub-component before the vevent. RFC 7265 3.3 states that the grouping of properties and sub-components does not retain the original order and that the semantics of a component are preserved. Every property and sub-component is otherwise identical.",
  },
  {
    id: "TEXT-LINE-BREAK-FORM",
    fixture: /^(ics\/unicode-folded-defined|jcal\/typed)\.ics$/,
    pair: "javaJcal/javaIcs",
    path: /^\/2\/(1\/1\/5|0\/1\/4)\/3$/,
    category: "RFC_EQUIVALENT",
    rfc: "RFC 5545 3.3.11; RFC 7265 3.1",
    reason:
      "RFC 5545 3.3.11 writes a line break in a TEXT value as the escape sequence \\n and does not pin the decoded byte sequence; RFC 7265 3.1 requires unescaping. Biweekly's two readers decode to LF and CRLF, which denote the same line break.",
  },
  {
    id: "PARAMETER-LINE-BREAK-FORM",
    fixture: "jcal/typed.ics",
    pair: /^(sdkJcal\/pythonSource|icalJsSource\/pythonSource|pythonJcal\/pythonRendered|javaJcal\/javaIcs)$/,
    path: /^\/2\/0\/1\/7\/1\/cn$/,
    category: "RFC_EQUIVALENT",
    rfc: "RFC 6868 3",
    reason:
      "RFC 6868 3 requires ^n to be decoded into an appropriate formatted line break according to the type of system being used. Zakruor and ical.js decode to LF; Python icalendar and Biweekly decode to CRLF. Both are permitted.",
  },
  {
    id: "BASE64-ON-TEXT-KEPT-BY-READER",
    fixture: "jcal/typed.ics",
    pair: /^(sdkJcal\/icalJsSource|sdkJcal\/pythonSource|javaJcal\/javaIcs)$/,
    path: /^\/2\/0\/1\/5\/(1\/encoding|3)$/,
    category: "THIRD_PARTY_NONCONFORMING",
    rfc: "RFC 7265 3.1",
    reason:
      "For a value type other than BINARY the ENCODING=BASE64 parameter MUST be removed and the value MUST be base64 decoded. Zakruor emits the decoded text without the parameter; ical.js and Python icalendar keep ENCODING=BASE64 with the still-encoded value, and Biweekly keeps it on the ICS path.",
  },
  {
    id: "BASE64-ON-TEXT-NORMALIZED-ON-OUTPUT",
    fixture: "jcal/typed.ics",
    pair: /^(icalJsSource\/icalJsRendered|pythonSource\/pythonRendered)$/,
    path: /^\/2\/0\/1\/5\/(1\/encoding|3)$/,
    category: "RFC_EQUIVALENT",
    rfc: "RFC 5545 3.2.7; RFC 7265 3.1",
    reason:
      "The fixture carries ENCODING=BASE64 on a TEXT value, which RFC 5545 3.2.7 reserves for BINARY. RFC 7265 3.1 mandates removing the parameter and decoding, so the rendered ICS carries the same TEXT value in plain form. The original bytes stay available through restoreOriginal and are never presented as this rendering.",
  },
  {
    id: "ENCODING-PARAMETER-ON-BINARY",
    fixture: "jcal/typed.ics",
    pair: /^(sdkJcal\/pythonSource|icalJsSource\/pythonSource|sdkJcal\/pythonJcal)$/,
    path: /^\/2\/0\/1\/9\/1\/encoding$/,
    category: "RFC_EQUIVALENT",
    rfc: "RFC 7265 3.5, 3.6.1; RFC 5545 3.3.1",
    reason:
      "RFC 7265 3.5 keeps every parameter except VALUE in the parameters object, and 3.6.1 identifies BINARY by the type identifier with a base64 string, so both jCal forms denote the same value. Zakruor and ical.js keep encoding=BASE64; Python icalendar drops it. RFC 5545 3.3.1 requires ENCODING=BASE64 again when converting back to iCalendar, which Zakruor re-adds.",
  },
  {
    id: "RESOURCES-NOT-SPLIT-ON-ICS-READ",
    fixture: "jcal/typed.ics",
    pair: /^(sdkJcal\/pythonSource|icalJsSource\/pythonSource)$/,
    path: /^\/2\/0\/1\/12\/(3|4)$/,
    category: "THIRD_PARTY_INCOMPLETE",
    rfc: "RFC 5545 3.8.1.10; RFC 7265 3.4",
    reason:
      "RFC 5545 3.8.1.10 defines RESOURCES as 'text *(\",\" text)', and RFC 7265 3.4 requires each value to be another element of the property array. Zakruor and ical.js split 'Table,Chairs' into two values; Python icalendar keeps the joined string as a single TEXT value.",
  },
  {
    id: "RESOURCES-SECOND-VALUE-DROPPED-ON-JCAL-READ",
    fixture: "jcal/typed.ics",
    pair: "sdkJcal/pythonJcal",
    path: /^\/2\/0\/1\/12\/4$/,
    category: "THIRD_PARTY_INCOMPLETE",
    rfc: "RFC 7265 3.4",
    reason:
      "icalendar.prop.text.from_jcal reads jcal_property[3] only, so the second value of a multi-valued property is dropped. RFC 7265 3.4 requires each value of a multi-valued property to be another element.",
  },
  {
    id: "RESOURCES-READERS-DISAGREE",
    fixture: "jcal/typed.ics",
    pair: "pythonJcal/pythonRendered",
    path: /^\/2\/0\/1\/12\/3$/,
    category: "THIRD_PARTY_INCOMPLETE",
    rfc: "RFC 5545 3.8.1.10; RFC 7265 3.4",
    reason:
      "Python icalendar's two readers disagree with each other: from_jcal keeps only the first value, while from_ical keeps 'Table,Chairs' as one joined value. Both deviate from RFC 5545 3.8.1.10 and RFC 7265 3.4; the SDK value is the same in both directions.",
  },
  {
    id: "REQUEST-STATUS-ESCAPED-SEMICOLON",
    fixture: "jcal/typed.ics",
    pair: /^(sdkJcal\/pythonSource|icalJsSource\/pythonSource|sdkJcal\/pythonJcal)$/,
    path: /^\/2\/0\/1\/19\/3\/[12]$/,
    category: "THIRD_PARTY_NONCONFORMING",
    rfc: "RFC 5545 3.8.8.3, 3.3.11",
    reason:
      "REQUEST-STATUS is two or three TEXT values separated by an unescaped SEMICOLON, and an escaped semicolon inside a TEXT value stays part of that value. '2.0;OK\\; updated;Extra\\, info' therefore yields code '2.0', description 'OK; updated' and data 'Extra, info'. Zakruor and ical.js agree; Python icalendar splits on the escaped semicolon and yields 'OK' plus ' updated;Extra, info'.",
  },
  {
    id: "PERIOD-LOST-ON-JCAL-READ",
    fixture: "jcal/typed.ics",
    pair: "sdkJcal/javaJcal",
    path: /^\/2\/0\/1\/17\/(2|3|4)$/,
    category: "THIRD_PARTY_INCOMPLETE",
    rfc: "RFC 7265 3.6.9, 3.4",
    reason:
      "A period value element must be an array of two JSON strings (date-time plus duration, or date-time plus date-time), and each period of a multi-valued RDATE must be another element. Biweekly's JCalReader reports type 'date-time' with an empty value and drops the second period entirely.",
  },
  {
    id: "PERIOD-READERS-DISAGREE",
    fixture: "jcal/typed.ics",
    pair: "javaJcal/javaIcs",
    path: /^\/2\/0\/1\/17\/(2|3|4)$/,
    category: "THIRD_PARTY_INCOMPLETE",
    rfc: "RFC 7265 3.6.9",
    reason:
      "Biweekly's ICS reader keeps the period structure while its jCal reader loses it, so its own two readers disagree. The SDK jCal satisfies RFC 7265 3.6.9 in both directions.",
  },
  {
    id: "BOOLEAN-AS-STRING",
    fixture: "jcal/typed.ics",
    pair: /^(sdkJcal\/javaJcal|javaJcal\/javaIcs)$/,
    path: /^\/2\/0\/1\/20\/3$/,
    category: "THIRD_PARTY_NONCONFORMING",
    rfc: "RFC 7265 3.6.2",
    reason:
      "A BOOLEAN value must be a JSON boolean. Biweekly writes the string 'true' on the jCal path and 'TRUE' on the ICS path.",
  },
  {
    id: "FLOAT-AS-STRING",
    fixture: "jcal/typed.ics",
    pair: /^(sdkJcal\/javaJcal|javaJcal\/javaIcs)$/,
    path: /^\/2\/0\/1\/23\/3$/,
    category: "THIRD_PARTY_NONCONFORMING",
    rfc: "RFC 7265 3.6.7",
    reason:
      "A FLOAT value must be a JSON primitive number. Biweekly writes '1.0E-7' on the jCal path and '0.0000001' on the ICS path, both as strings.",
  },
  {
    id: "TIME-BASIC-FORMAT",
    fixture: "jcal/typed.ics",
    pair: "javaJcal/javaIcs",
    path: /^\/2\/0\/1\/21\/3$/,
    category: "THIRD_PARTY_NONCONFORMING",
    rfc: "RFC 7265 3.6.12",
    reason:
      "A TIME value must use the ISO 8601 extended complete representation (HH:MM:SS) and reduced accuracy MUST NOT be used. Biweekly's writeJson emits the extended form on the jCal path and echoes the iCalendar basic form '123456Z' on the ICS path.",
  },
  {
    id: "UTC-OFFSET-BASIC-FORMAT",
    fixture: "jcal/typed.ics",
    pair: "javaJcal/javaIcs",
    path: /^\/2\/0\/1\/22\/3$/,
    category: "THIRD_PARTY_NONCONFORMING",
    rfc: "RFC 7265 3.6.14",
    reason:
      "A UTC-OFFSET value must separate the hour and minute components with ':'. Biweekly's writeJson emits '+01:23:45' on the jCal path and echoes the iCalendar basic form '+012345' on the ICS path.",
  },
];
