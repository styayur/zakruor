import { describe, expect, it } from "vitest";
import { convertCalendar, inspectCalendar, validateCalendar } from "../src/index.js";
import { addDays, formatDuration, formatTime, parseDuration, parseTime, parseUtcOffset, utcInstantKey } from "../src/domain/time.js";
import { applyDuration } from "../src/domain/recurrence.js";
import { readFixture } from "./helpers.js";

const eastern = readFixture("time", "eastern.ics");
const utc = readFixture("ics", "utc-floating.ics");
const date = readFixture("ics", "all-day.ics");
const alarms = readFixture("ics", "valarm.ics");
const preview = (s: string) => inspectCalendar(s).events[0]!.recurrence!;
const errors = (s: string) => validateCalendar(s).diagnostics.filter(d => d.severity === "error").map(d => d.code);

describe("RFC 5545 validation scope", () => {
  it("separates structural recovery, semantic validity and retained data", () => {
    expect(validateCalendar(utc)).toMatchObject({ valid: true, structure: "VALID", semantics: "VALID", conformance: "VALID_WITHIN_SCOPE" });
    expect(validateCalendar(readFixture("ics", "damaged.ics"))).toMatchObject({ valid: false, structure: "INVALID", semantics: "UNVERIFIABLE" });
    expect(validateCalendar(utc.replace("DTSTAMP:", "X-STAMP:"))).toMatchObject({
      valid: false, structure: "VALID", semantics: "INVALID", conformance: "INVALID",
    });
    const unknown = validateCalendar(readFixture("ics", "unknown.ics"));
    expect(unknown.conformance).toBe("UNVERIFIABLE");
    expect(unknown.preserved).toContain("UNKNOWN_COMPONENT");
  });

  it.each([
    ["VERSION:", "X-VERSION:", "MISSING_VERSION"], ["PRODID:", "X-PRODID:", "MISSING_PRODID"],
    ["UID:", "X-UID:", "MISSING_UID"], ["DTSTAMP:", "X-STAMP:", "MISSING_DTSTAMP"],
    ["DTSTART:", "X-START:", "MISSING_DTSTART"], ["20240102T101500Z", "20240102T101500", "INVALID_UTC_TIME"],
    ["SUMMARY:", "UID:again\r\nSUMMARY:", "DUPLICATE_PROPERTY"], ["SUMMARY:", "STATUS:COMPLETED\r\nSUMMARY:", "INVALID_STATUS"],
    ["DTEND:", "DTEND;VALUE=DATE:", "TIME_VALUE_MISMATCH"], ["DTSTART:", "DTSTART;VALUE=TEXT:", "VALUE_TYPE"],
    ["DTEND:20240701T130000Z", "DTEND;VALUE=DATE:20240702", "DTEND_TYPE_MISMATCH"],
    ["DTEND:20240701T130000Z", "DTEND:20240701T120000Z", "DTEND_NOT_AFTER_DTSTART"],
    ["DTSTART:20240701T120000Z", "DTSTART:20240701T120000+0100", "NUMERIC_OFFSET_TIME"],
    ["PT45M", "P1W2D", "INVALID_DURATION"], ["PT45M", "PT0S", "INVALID_DURATION"],
  ])("validates %s → %s", (from, to, code) => {
    expect(errors(utc.replace(from, to))).toContain(code);
  });

  it("uses METHOD-aware DTSTART requirements and honors DATE-only durations", () => {
    const scheduling = utc.replace("VERSION:", "METHOD:CANCEL\r\nVERSION:").replace(/DTSTART:20240702T090000\r?\nDURATION:PT45M/, "STATUS:CANCELLED");
    expect(validateCalendar(scheduling).calendar!.events[1]!.start).toBeUndefined();
    expect(errors(scheduling)).not.toContain("MISSING_DTSTART");
    expect(errors(date.replace("DTEND;VALUE=DATE:20240503", "DURATION:PT24H"))).toContain("INVALID_DURATION");
    expect(errors(date.replace("DTEND;VALUE=DATE:20240503", "DURATION:P1D"))).toEqual([]);
    expect(errors(date.replace("DTSTART;VALUE=DATE", "DTSTART"))).toContain("TIME_VALUE_MISMATCH");
  });

  it("checks VALARM shape, relative trigger anchors and UTC absolute triggers", () => {
    expect(errors(alarms)).toEqual([]);
    expect(errors(alarms.replace("DESCRIPTION:", "X-DESCRIPTION:"))).toContain("ALARM_DESCRIPTION");
    expect(errors(alarms.replace("TRIGGER:", "REPEAT:3\r\nTRIGGER:"))).toContain("ALARM_REPEAT");
    expect(errors(alarms.replace("TRIGGER:-PT2H", "TRIGGER;VALUE=DATE-TIME:20240610T060000"))).toContain("ALARM_TRIGGER");
    expect(errors(alarms.replace("TRIGGER:", "TRIGGER;RELATED=END:").replace("DTEND:", "X-END:"))).toContain("ALARM_ANCHOR");
    expect(errors(alarms.replace("ACTION:DISPLAY", "ACTION:EMAIL"))).toContain("ALARM_EMAIL");
    expect(validateCalendar(alarms.replaceAll("VALARM", "VEVENT")).structure).toBe("INVALID");
  });
});

describe("calendar arithmetic", () => {
  it("never remaps the first 99 years to the twentieth century", () => {
    expect(formatTime(addDays(parseTime("00010101").time!, 1))).toBe("00010102");
    expect(formatTime(addDays(parseTime("00040228").time!, 1))).toBe("00040229");
    expect(formatTime(addDays(parseTime("00991231").time!, 1))).toBe("01000101");
    expect(utcInstantKey(parseTime("00010101T040000+0230").time!)).toBe("00010101T013000Z");
    expect(utcInstantKey(parseTime("00010101T040000", "Test/Eastern").time!)).toBeNull();
  });

  it.each(["00000101", "19000229", "20240101T1230", "20240101T000000-0000", "20240101T123456+2400", "20240101T123456+1260"])("rejects %s", value => {
    expect(parseTime(value).ok).toBe(false);
  });

  it("checks UTC offset ranges, precision and forbidden combinations", () => {
    expect(parseTime("20240101T123456+0130", "Test/Eastern").ok).toBe(false);
    expect(parseUtcOffset("+235959")).toBe(86399);
    expect(parseUtcOffset("-000000")).toBeUndefined();
    expect(parseUtcOffset("-010060")).toBeUndefined();
    expect(parseUtcOffset("+240000")).toBeUndefined();
    expect(parseTime("20240101T123456", " ")).toMatchObject({ ok: false });
  });

  it("retains leap-second values without silently rolling into tomorrow", () => {
    expect(parseTime("19970630T125960Z").ok).toBe(false);
    expect(parseTime("19970629T235960Z").ok).toBe(false);
    const parsed = validateCalendar(utc.replace("20240701T120000Z", "19970630T235960Z"));
    expect(parsed.calendar!.events[0]!.start?.second).toBe(60);
    expect(parsed.unverifiable).toContain("LEAP_SECOND_UNVERIFIABLE");
    expect(parsed.conformance).toBe("UNVERIFIABLE");
  });

  it("models nominal days and exact seconds separately", () => {
    expect(parseDuration("P1D")).toMatchObject({ nominalDays: 1, exactSeconds: 0 });
    expect(parseDuration("PT24H")).toMatchObject({ nominalDays: 0, exactSeconds: 86400 });
    expect(parseDuration("P2W3D").ok).toBe(false);
    expect(parseDuration("PT1H2S").ok).toBe(false);
    expect(parseDuration("PT9007199254740992S").ok).toBe(false);
    expect(parseDuration(formatDuration(3601))).toMatchObject({ seconds: 3601 });
    expect(applyDuration(parseTime("20240309T090000", "Test/Eastern").time!, "PT24H")).toBeUndefined();
  });
});

describe("timezone definitions are scoped to each VCALENDAR", () => {
  it("resolves forward references and rejects missing definitions in generated ICS", () => {
    expect(errors(eastern)).toEqual([]);
    expect(errors(readFixture("ics", "unicode-folded-defined.ics"))).toEqual([]);
    const incomplete = readFixture("ics", "unicode-folded.ics");
    expect(errors(incomplete)).toContain("TZID_WITHOUT_VTIMEZONE");
    expect(convertCalendar(incomplete, { to: "ics", allowLossy: true })).toMatchObject({ ok: false, output: "", status: "BLOCKED" });
    expect(errors(eastern + eastern.replace(/BEGIN:VTIMEZONE[\s\S]*?END:VTIMEZONE\r\n/, ""))).toContain("TZID_WITHOUT_VTIMEZONE");
  });

  it("rejects duplicate, empty, malformed and illegally nested observances", () => {
    const body = eastern.match(/BEGIN:VTIMEZONE[\s\S]*?END:VTIMEZONE\r\n/)![0];
    expect(errors(eastern.replace(body, body + body))).toContain("DUPLICATE_TZID");
    expect(errors(eastern.replace(/BEGIN:DAYLIGHT[\s\S]*?END:STANDARD\r\n/, ""))).toContain("EMPTY_VTIMEZONE");
    expect(errors(eastern.replace("TZID:Test", "X-ZONE:Test"))).toContain("VTIMEZONE_WITHOUT_TZID");
    expect(errors(eastern.replace("-0500", "-0000"))).toContain("INVALID_UTC_OFFSET");
    expect(errors(eastern.replace("TZOFFSETTO:", "X-TO:"))).toContain("MISSING_TZOFFSETTO");
    expect(errors(eastern.replace("20070311T020000", "20070311T020000Z"))).toContain("INVALID_OBSERVANCE_TIME");
    expect(errors(eastern.replace("BYDAY=2SU", "BYDAY=2SU;UNTIL=20300401"))).toContain("INVALID_ZONE_RULE");
    expect(errors(eastern.replaceAll("STANDARD", "VALARM"))).toContain("INVALID_NESTING");
  });

  it("uses explicit rules for DST, inclusive UTC UNTIL, nominal days and inherited exact spans", () => {
    expect(preview(eastern).instances.map(x => x.end?.value)).toEqual(["20240310T090000", "20240311T090000", "20240312T090000"]);
    expect(preview(eastern.replace("P1D", "PT24H")).instances[0]?.end?.value).toBe("20240310T100000");
    const explicit = eastern.replace("DURATION:P1D", "DTEND;TZID=Test/Eastern:20240310T090000");
    expect(preview(explicit).instances[1]?.end?.value).toBe("20240311T080000");
    expect(preview(eastern.replace("COUNT=3", "UNTIL=20240310T130000Z")).total).toBe(2);
    expect(preview(eastern.replace("COUNT=3", "UNTIL=20240310T125959Z")).total).toBe(1);
    expect(preview(eastern.replace("COUNT=3", "UNTIL=20240310T090000")).expandable).toBe(false);
    expect(preview(eastern).instances[0]?.end?.utcInstant).toBeUndefined();
  });

  it("skips generated DST gaps, resolves explicit gaps with the earlier offset and picks the first fold", () => {
    const gap = eastern.replace("T090000", "T023000");
    expect(preview(gap).instances.map(x => x.start.value)).toEqual(["20240309T023000", "20240311T023000", "20240312T023000"]);
    expect(preview(gap).instances[0]!.end?.value).toBe("20240310T033000");
    const explicit = gap.replace("20240309", "20240310").replace("P1D", "PT1H");
    expect(inspectCalendar(explicit).diagnostics.some(d => d.code === "DST_GAP")).toBe(true);
    expect(preview(explicit).instances[0]?.end?.value).toBe("20240310T043000");
    const fold = eastern.replace("20240309T090000", "20241103T013000").replace("COUNT=3", "UNTIL=20241103T053000Z");
    expect(inspectCalendar(fold).diagnostics.some(d => d.code === "DST_FOLD")).toBe(true);
    expect(preview(fold).total).toBe(1);
  });

  it("supports observance RDATE in local time and rejects invalid offsets or UTC onsets", () => {
    const explicit = eastern.replace(/RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU/, "RDATE:20240310T020000")
      .replace(/RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU/, "RDATE:20241103T020000");
    expect(preview(explicit.replace("P1D", "PT24H")).instances[0]!.end?.value).toBe("20240310T100000");
    expect(errors(explicit.replace("RDATE:20240310T020000", "RDATE:20240310T020000Z"))).toContain("INVALID_OBSERVANCE_TIME");
    expect(errors(explicit.replace("TZOFFSETFROM:-0400", "TZOFFSETFROM:+2400"))).toContain("INVALID_UTC_OFFSET");
  });

  it("never substitutes system rules for an unsupported definition", () => {
    const unknown = eastern.replaceAll("Test/Eastern", "America/New_York").replace("BYDAY=2SU", "BYDAY=SU;BYSETPOS=2");
    expect(validateCalendar(unknown).unverifiable).toContain("ZONE_UNVERIFIABLE");
    expect(preview(unknown)).toMatchObject({ expandable: false, instances: [] });
    expect(convertCalendar(unknown, { to: "ics" }).status).toBe("BLOCKED");
  });
});

describe("recurrence identity across an explicit DST gap", () => {
  const replaceRule = (line: string) => eastern.replace("RRULE:FREQ=DAILY;COUNT=3", line);
  const period = (body: string) => replaceRule("RDATE;TZID=Test/Eastern;VALUE=PERIOD:" + body);
  const aliases = replaceRule("RDATE;TZID=Test/Eastern:20240310T023000,20240310T033000");
  const series = eastern.replace("20240309T090000", "20240309T033000");

  it("compares PERIOD endpoints using the explicit offset before a gap", () => {
    for (const tail of ["20240310T031500", "20240310T033000"]) {
      const input = period("20240310T023000/" + tail);
      expect(errors(input)).toContain("INVALID_RDATE_PERIOD");
      expect(preview(input)).toMatchObject({ expandable: false, instances: [] });
      expect(convertCalendar(input, { to: "jcal", allowLossy: true })).toMatchObject({ ok: false, output: "" });
    }
    // 03:15 at -04:00 precedes the explicitly specified 02:30 at -05:00.
    const positive = period("20240310T031500/20240310T023000");
    expect(errors(positive)).toEqual([]);
    expect(preview(positive).instances.at(-1)?.end?.value).toBe("20240310T023000");
  });

  it("rejects disagreeing durations for alternate spellings of a single PERIOD", () => {
    const input = period("20240310T023000/PT1H,20240310T033000/20240310T050000");
    expect(errors(input)).toContain("CONFLICTING_RDATE_PERIOD");
    expect(preview(input).expandable).toBe(false);
    const matching = period("20240310T023000/PT1H,20240310T033000/20240310T043000");
    expect(preview(matching).total).toBe(2);
  });

  it("deduplicates equal instants and declines an ambiguous nominal end", () => {
    expect(preview(aliases.replace("P1D", "PT24H")).total).toBe(2);
    expect(validateCalendar(aliases).conformance).toBe("UNVERIFIABLE");
    expect(convertCalendar(aliases, { to: "ics" }).status).toBe("BLOCKED");
    expect(preview(aliases)).toMatchObject({ expandable: false, instances: [] });
    const excluded = replaceRule("RDATE;TZID=Test/Eastern:20240310T023000\r\nEXDATE;TZID=Test/Eastern:20240310T033000");
    expect(preview(excluded).total).toBe(1);
  });

  it.each(["FREQ=DAILY;COUNT=3", "COUNT=3;BYDAY=SA,SU,MO;FREQ=WEEKLY", "FREQ=DAILY;UNTIL=20240311T073000Z"])(
    "applies explicit EXDATE against generated %s by effective time", rule => {
      const input = series.replace("FREQ=DAILY;COUNT=3", rule + "\r\nEXDATE;TZID=Test/Eastern:20240310T023000");
      expect(preview(input).instances.map(i => i.start.value)).toEqual(["20240309T033000", "20240311T033000"]);
    },
  );

  it("matches a cancellation once and rejects duplicate override identities", () => {
    const override = series.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT\r?\n/)![0]
      .replace("20240309T033000", "20240310T033000")
      .replace("RRULE:FREQ=DAILY;COUNT=3", "STATUS:CANCELLED\r\nRECURRENCE-ID;TZID=Test/Eastern:20240310T023000");
    const single = series.replace("END:VCALENDAR", override + "END:VCALENDAR");
    expect(preview(single)).toMatchObject({ total: 3, overrides: 1, cancelled: 1 });
    expect(inspectCalendar(single, { maxInstances: 0 }).events[0]!.recurrence).toMatchObject({ expandable: false, instances: [] });
    const duplicate = single.replace("END:VCALENDAR", override.replace("T023000", "T033000") + "END:VCALENDAR");
    expect(errors(duplicate)).toContain("DUPLICATE_EVENT_IDENTITY");
    expect(preview(duplicate)).toMatchObject({ expandable: false, instances: [] });
  });
});
