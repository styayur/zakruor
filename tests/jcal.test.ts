import { describe, expect, it } from "vitest";
import ICAL from "ical.js";
import { parseRaw, parseContentLine, encodeTextValue, restoreOriginal } from "../src/document/raw.js";
import { parseJcal, rawToJcal, jcalToIcs, type JCalComponent } from "../src/adapters/jcal/jcal.js";
import { convertCalendar } from "../src/index.js";
import { readFixture } from "./helpers.js";

function convertRaw(text: string): JCalComponent[] {
  const result = parseRaw(text);
  expect(result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const components = rawToJcal(result.document!.components);
  expect(components.length).toBeGreaterThan(0);
  return components;
}

function render(component: JCalComponent): string {
  const result = jcalToIcs([component]);
  expect(result.diagnostics).toEqual([]);
  expect(result.text.length).toBeGreaterThan(0);
  return result.text;
}

function property(entry: unknown): string {
  return JSON.stringify(["vcalendar", [entry], []]);
}

describe("RFC 7265 object and stream", () => {
  it("accepts Appendix B.1.2 and emits an explicit DATE as required by section 3.5.1", () => {
    const source = readFixture("jcal", "rfc7265-b1.json");
    const expected = JSON.parse(source);
    for (const input of [source, JSON.stringify([expected, expected])]) {
      const parsed = parseJcal(input);
      expect(parsed.diagnostics).toEqual([]);
      expect(parsed.components).toEqual(input === source ? [expected] : [expected, expected]);
      const result = jcalToIcs(parsed.components!);
      expect(result.text).toContain("DTSTART;VALUE=DATE:20081006");
      expect(convertRaw(result.text)).toEqual(parsed.components);
    }
    const actual = convertCalendar(source, { to: "ics" });
    expect(actual.ok, JSON.stringify(actual.diagnostics)).toBe(true);
    expect(ICAL.parse(actual.output)).toEqual(expected);
  });

  it.each(["basic", "all-day", "recurring", "rdate-exdate", "valarm", "unknown", "timezone-custom", "recurrences-overrides"])(
    "interoperates with ical.js on %s", (name) => {
      const source = readFixture("ics", name + ".ics");
      const expected = ICAL.parse(source);
      const actual = convertRaw(source);
      expect(actual).toEqual([expected]);
      expect(ICAL.parse(render(actual[0]!))).toEqual(expected);
      expect(convertRaw(ICAL.stringify(actual[0]!))).toEqual(actual);
      expect(parseJcal(JSON.stringify(expected)).components).toEqual(actual);
    },
  );

  it("rejects old inline children with an actionable migration diagnostic", () => {
    const result = convertCalendar(readFixture("jcal", "legacy.json"), { to: "ics" });
    expect(result.diagnostics.map((d) => d.code)).toContain("JCAL_LEGACY_SHAPE");
    expect(result.output).toBe("");
  });
});

describe("typed values and escaping", () => {
  it("distinguishes lists from structured values and preserves opaque content", () => {
    const original = readFixture("jcal", "typed.ics");
    const calendar = convertRaw(original)[0]!;
    const fields = calendar[2][0]![1];
    expect(fields).toEqual(expect.arrayContaining([
      ["summary", {}, "text", "Backslash\\ and newline\ncomma, semicolon;."],
      ["description", {}, "text", "你好"],
      ["location", {}, "text", "Lab"],
      ["attendee", { cn: "Ms: \"Li\"; ^North\nDesk 1" }, "cal-address", "mailto:li@example.org"],
      ["attendee", { "delegated-to": ["mailto:one@example.org", "mailto:two@example.org"] }, "cal-address", "mailto:other@example.org"],
      ["attach", { encoding: "BASE64" }, "binary", "AP8Q"],
      ["geo", {}, "float", [37.386013, -122.082932]],
      ["categories", {}, "text", "One, Two", "Three"],
      ["resources", {}, "text", "Table", "Chairs"],
      ["url", {}, "uri", "https://example.org/a?x=1,2"],
      ["sequence", {}, "integer", 1],
      ["rrule", {}, "recur", { freq: "MONTHLY", bymonthday: [1, 15, -1], until: "2025-03-01T08:00:00Z" }],
      ["rdate", {}, "period", ["2024-04-02T08:00:00Z", "PT30M"], ["2024-04-03T08:00:00Z", "2024-04-03T09:00:00Z"]],
      ["exdate", {}, "date-time", "2024-03-15T08:00:00Z", "2024-03-31T08:00:00Z"],
      ["request-status", {}, "text", ["2.0", "OK; updated", "Extra, info"]],
      ["x-flag", {}, "boolean", true],
      ["x-time", {}, "time", "12:34:56Z"],
      ["x-delta", {}, "utc-offset", "+01:23:45"],
      ["x-score", {}, "float", 1e-7],
      ["x-unknown", { constructor: "Bob" }, "unknown", "unprocessed\\,stuff;ok"],
    ]));
    const rendered = render(calendar);
    expect(rendered).toContain("X-SCORE;VALUE=FLOAT:0.0000001");
    expect(rendered).toContain("X-UNKNOWN;CONSTRUCTOR=Bob:unprocessed\\,stuff;ok");
    expect(rendered).toContain("ATTACH;ENCODING=BASE64;VALUE=BINARY:AP8Q");
    expect(rendered).not.toContain("VALUE=TEXT:Lab");
    expect(convertRaw(rendered)).toEqual([calendar]);
  });

  it("handles single-item arrays, explicit non-default types and CRLF as data", () => {
    const calendar: JCalComponent = ["vcalendar", [
      ["summary", { language: ["en"], "x-title": "^\"A\nB" }, "text", "one\r\nDESCRIPTION:two"],
      ["attach", {}, "binary", "AQI="],
      ["rrule", {}, "recur", { byday: ["MO"], bymonth: [1], freq: "YEARLY", wkst: "SU" }],
      ["freebusy", {}, "period", ["2025-01-01T12:00:00Z", "P1D"]],
    ], []];
    const text = render(calendar);
    expect(text).toContain("X-TITLE=^^^'A^nB:one\\nDESCRIPTION:two");
    expect(text).not.toContain("\r\nDESCRIPTION:");
    expect(text).toContain("ATTACH;ENCODING=BASE64;VALUE=BINARY:AQI=");
    expect(text).toContain("RRULE:FREQ=YEARLY;BYDAY=MO;BYMONTH=1;WKST=SU");
    expect(text).toContain("FREEBUSY:20250101T120000Z/P1D");
  });

  it("round-trips seeded escaped Unicode and verifies bytes independently of rendering", () => {
    const symbols = [" ", ",", ";", "\\", "\n", "👩", "山", ":", "\"", "^", "n", "a"];
    let seed = 72656868;
    function sample(): string {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return symbols[seed % symbols.length]!;
    }
    for (let i = 0; i < 64; i++) {
      const value = Array.from({ length: 40 + i }, sample).join("");
      const line = "SUMMARY:" + encodeTextValue(value);
      const ics = ["BEGIN:VCALENDAR", line, "END:VCALENDAR"].join("\n");
      const document = parseRaw(ics).document!;
      expect(restoreOriginal(document)).toEqual(new TextEncoder().encode(ics));
      const calendar = convertRaw(ics)[0]!;
      expect(calendar[1][0]![3]).toBe(value);
      const rendered = render(calendar);
      expect(rendered.split("\r\n").every((s) => new TextEncoder().encode(s).length <= 75)).toBe(true);
      expect(convertRaw(rendered)).toEqual([calendar]);
    }
  });
});

describe("bounded rejection", () => {
  it("reports invalid type and value combinations without emitting partial calendars", () => {
    const invalid: unknown[] = [
      ["end", {}, "text", "VCALENDAR"], ["begin", {}, "unknown", "VEVENT"],
      ["geo", {}, "float", 4, 6], ["geo", {}, "float", [1, 2, 3]],
      ["summary", { value: "TEXT" }, "text", "x"], ["summary", [], "text", "x"],
      ["summary", {}, "text", "a", "b"], ["summary", {}, "text", "\uD800"],
      ["summary", { language: [] }, "text", "x"], ["summary", { cn: "\0" }, "text", "x"],
      ["summary", { language: ["en", "de"] }, "text", "x"], ["x", {}, "unknown", "a\r\nb"],
      ["dtstart", {}, "date", "2025-02-29"], ["dtstart", {}, "date-time", "2025-01-01T24:00:00Z"],
      ["dtstart", { tzid: "Europe/Berlin" }, "date-time", "2025-01-01T00:00:00Z"],
      ["dtstart", {}, "date-time", "2025-01-01T09:00:00+03:00"],
      ["sequence", {}, "integer", 2147483648], ["sequence", {}, "integer", 1.2],
      ["rrule", {}, "recur", "FREQ=DAILY"], ["rrule", {}, "recur", { freq: "DAILY", count: "1" }],
      ["rrule", {}, "recur", { freq: "DAILY", bysecond: [61] }],
      ["rdate", {}, "period", "2025-03-01T09:00:00/PT1H"],
      ["rdate", {}, "period", ["2025-03-01T09:00:00", "PT0S"]],
      ["attach", {}, "binary", "AB=="], ["attach", {}, "binary", "broken"],
      ["x", {}, "boolean", "true"], ["url", {}, "uri", "https://example.org/\r\nA:1"],
      ["x-time", {}, "time", "09:30"], ["x-offset", {}, "utc-offset", "-00:00"],
      ["x-flag", {}, "unknown", { ignored: true }], ["summary", {}, "x-new", "x"],
    ];
    for (const item of invalid) {
      const parsed = parseJcal(property(item));
      expect(parsed.components, JSON.stringify(item)).toBeNull();
      expect(parsed.diagnostics[0]?.status).toBe("BLOCKED");
      expect(jcalToIcs([["vcalendar", [item], []]] as JCalComponent[]).text).toBe("");
    }
  });

  it("rejects dangerous JSON before key collapse or number rounding", () => {
    const cases = [
      '["vcalendar",[["summary",{"cn":"a","c\\u006e":"b"},"text","x"]],[]]',
      '["vcalendar",[["sequence",{},"integer",1.00000000000000001]],[]]',
      "[".repeat(5000) + "]".repeat(5000), "[]", "{}", "[", "false",
    ];
    for (const source of cases) expect(parseJcal(source).components).toBeNull();
    const input = readFixture("jcal", "basic.json");
    for (const limit of ["maxBytes", "maxStringLength", "maxDepth", "maxComponents", "maxProperties", "maxLineBytes", "maxParameters"]) {
      expect(parseJcal(input, { [limit]: 0 }).components, limit).toBeNull();
    }
  });

  it("rejects malformed ICS encodings, duplicate params and ambiguous types", () => {
    for (const line of [
      "ATTACH;VALUE=BINARY:AA==", "ATTACH;VALUE=BINARY;ENCODING=BASE64:!",
      "SUMMARY;ENCODING=BASE64:/w==", "X-MISSING;VALUE=UNKNOWN:test", "X-BOOL;VALUE=BOOLEAN:maybe",
      "DTSTART:20240401", "SUMMARY;CN=A;CN=B:x", "X-INT;VALUE=INTEGER:1.1", "X-FLOAT;VALUE=FLOAT:1.00000000000000001",
    ]) {
      const entry = parseContentLine(line)!;
      const raw = { name: "VCALENDAR", properties: [{ ...entry, raw: line, line: 1 }], line: 1, components: [] };
      expect(rawToJcal([raw]), line).toEqual([]);
    }
  });
});
