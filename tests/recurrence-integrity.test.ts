import { describe, expect, it } from "vitest";
import ICAL from "ical.js";
import { inspectCalendar, validateCalendar } from "../src/index.js";
import { parseRruleParts } from "../src/domain/rrule.js";
import { readFixture } from "./helpers.js";

const weekly = readFixture("ics", "recurring.ics");
const overrides = readFixture("ics", "recurrences-overrides.ics");
const extra = readFixture("ics", "rdate-exdate.ics");
const preview = (s: string, maxInstances?: number) => inspectCalendar(s, { maxInstances }).events[0]!.recurrence!;
const weeklyRule = (s: string) => weekly.replace("FREQ=WEEKLY;COUNT=5;BYDAY=WE,FR", s);
const rewrite = (properties: string) => extra.replace(/RRULE:[\s\S]+?(?=SUMMARY:)/, properties + "\r\n");

describe("recurrence set construction", () => {
  it("orders and deduplicates BYDAY relative to WKST before counting, including DTSTART", () => {
    for (const days of ["MO,FR", "FR,MO"]) {
      const first = weeklyRule("FREQ=WEEKLY;COUNT=1;BYDAY=" + days).replaceAll("20240103", "20240101");
      expect(preview(first).instances[0]!.start.value).toBe("20240101T140000Z");
    }
    for (const list of ["FR,WE", "WE,FR", "FR,FR,WE,WE"]) {
      const one = preview(weeklyRule("FREQ=WEEKLY;COUNT=1;BYDAY=" + list), 1);
      expect(one).toMatchObject({ total: 1, truncated: false });
      expect(one.instances[0]?.start.value).toBe("20240103T140000Z");
      expect(one.instances[0]?.end?.value).toBe("20240103T150000Z");
    }
    const starts = preview(weeklyRule("COUNT=4;FREQ=WEEKLY;WKST=FR;INTERVAL=2;BYDAY=WE,FR"));
    expect(starts.instances.map(i => i.start.value)).toEqual(["20240103T140000Z", "20240112T140000Z", "20240117T140000Z", "20240126T140000Z"]);
  });

  it("applies daily BYMONTH and negative BYMONTHDAY as filters before COUNT", () => {
    const filtered = weeklyRule("FREQ=DAILY;BYMONTH=1,3;BYMONTHDAY=-1;COUNT=2").replaceAll("20240103", "20240131");
    expect(preview(filtered).instances.map(i => i.start.value)).toEqual(["20240131T140000Z", "20240331T140000Z"]);
    expect(preview(rewrite("RDATE:20240201T090000Z,20240203T090000Z")).total).toBe(2);
    expect(preview(rewrite("RRULE:FREQ=DAILY;COUNT=1\r\nRDATE:20240203T090000Z"), 1).truncated).toBe(true);
  });

  it("checks seeded day permutations against the independent ical.js weekly iterator", () => {
    let seed = 0x55457265;
    const next = () => seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const week = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
    for (let i = 0; i < 64; i++) {
      const days = week.filter(d => d === "WE" || (next() & 4) !== 0);
      for (let n = days.length - 1; n > 0; n--) {
        const k = next() % (n + 1);
        [days[n], days[k]] = [days[k]!, days[n]!];
      }
      const count = next() % 10 + 1;
      const rule = "FREQ=WEEKLY;COUNT=" + count + ";BYDAY=" + days.join(",");
      const input = weeklyRule(rule);
      const ref = new ICAL.Component(ICAL.parse(input)).getFirstSubcomponent("vevent")!;
      const iterator = new ICAL.Event(ref).iterator();
      const reference = Array.from({ length: count }, () => iterator.next()?.toICALString());
      expect(preview(input).instances.map(i => i.start.value), rule).toEqual(reference);
    }
  });

  it("does not silently add missing DTSTART when its rule is inconsistent", () => {
    const inconsistent = weeklyRule("FREQ=WEEKLY;BYDAY=FR;COUNT=1");
    expect(validateCalendar(inconsistent).diagnostics.some(d => d.code === "RRULE_START_MISMATCH")).toBe(true);
    expect(preview(inconsistent)).toMatchObject({ expandable: false, instances: [] });
  });

  it("checks UNTIL and end types, including floating and all-day series", () => {
    const floating = weekly.replaceAll("T140000Z", "T140000").replaceAll("T150000Z", "T150000");
    expect(preview(floating.replace("COUNT=5", "UNTIL=20240105T140000")).total).toBe(2);
    expect(preview(floating.replace("COUNT=5", "UNTIL=20240105T140000Z")).expandable).toBe(false);
    expect(preview(weekly.replace("COUNT=5", "UNTIL=20240105T140000")).expandable).toBe(false);
    expect(preview(weekly.replace("COUNT=5", "UNTIL=20230105T140000Z")).expandable).toBe(false);
    expect(inspectCalendar(weekly).events[1]!.recurrence!.instances.at(-1)?.end?.value).toBe("20240106");
  });

  it("limits merged dates after exclusions and emits a truncation diagnostic only for actual truncation", () => {
    expect(preview(weekly, 5)).toMatchObject({ truncated: false, total: 5 });
    expect(preview(weekly, 0)).toMatchObject({ truncated: true, instances: [] });
    expect(preview(extra, 2)).toMatchObject({ total: 2, truncated: true });
    expect(preview(extra, 6)).toMatchObject({ total: 6, truncated: false });
    expect(preview(extra, Number.NaN).expandable).toBe(false);
    expect(preview(weeklyRule("FREQ=DAILY;INTERVAL=9007199254740991;COUNT=2")).truncated).toBe(true);
    expect(inspectCalendar(extra, { maxInstances: 2 }).diagnostics.some(d => d.code === "RECURRENCE_TRUNCATED")).toBe(true);
    expect(preview(rewrite("EXDATE:20240201T090000Z")).total).toBe(0);
  });

  it("counts before EXDATE, then merges RDATE and uses PERIOD-specific ends", () => {
    const input = rewrite("RRULE:FREQ=DAILY;COUNT=2\r\nEXDATE:20240201T090000Z\r\nRDATE;VALUE=PERIOD:20240202T090000Z/PT3H,20240203T090000Z/20240203T160000Z");
    const result = preview(input);
    expect(result.total).toBe(2);
    expect(result.instances.map(i => i.end?.value)).toEqual(["20240202T120000Z", "20240203T160000Z"]);
    expect(preview(input.replace("PT3H", "-PT3H")).expandable).toBe(false);
    expect(preview(input.replace("PT3H", "PT3H,20240202T090000Z/PT4H")).expandable).toBe(false);
    expect(preview(input.replace(";VALUE=PERIOD", "")).expandable).toBe(false);
  });

  it("keeps different clocks distinct and refuses a partial preview", () => {
    expect(preview(extra.replace("EXDATE:20240208T090000Z", "EXDATE:20240208T090000")).expandable).toBe(false);
    expect(preview(extra.replace("EXDATE:20240208T090000Z", "EXDATE;VALUE=DATE:20240208")).expandable).toBe(false);
    const custom = readFixture("ics", "timezone-custom.ics");
    const second = custom.match(/BEGIN:VTIMEZONE[\s\S]+?END:VTIMEZONE\r?\n/)![0].replace("Custom/Office", "Custom/Other").replaceAll("+0900", "+0700");
    const mixed = custom.replace("BEGIN:VEVENT", second + "BEGIN:VEVENT").replace("SUMMARY:", "RRULE:FREQ=DAILY;COUNT=2\r\nEXDATE;TZID=Custom/Other:20240602T100000\r\nSUMMARY:");
    expect(preview(mixed)).toMatchObject({ expandable: false, instances: [] });
    expect(validateCalendar(mixed).unsupported).toContain("RECURRENCE_DOMAIN_UNSUPPORTED");
  });

  it("replaces instances by original identity and preserves cancellation exactly once", () => {
    const result = preview(overrides);
    expect(result.instances).toHaveLength(4);
    expect(result.instances[1]).toMatchObject({ recurrenceId: "20240102T100000Z", start: { value: "20240102T140000Z" } });
    expect(result.instances[2]).toMatchObject({ cancelled: true, status: "CANCELLED" });
    expect(result.instances.map(i => i.end?.value)).toEqual(["20240101T110000Z", "20240102T150000Z", "20240103T110000Z", "20240104T110000Z"]);
    const duplicates = overrides.replace("RECURRENCE-ID:20240103", "RECURRENCE-ID:20240102");
    expect(preview(duplicates).expandable).toBe(false);
    expect(validateCalendar(duplicates).valid).toBe(false);
    expect(preview(overrides.replace("RECURRENCE-ID:20240103", "RECURRENCE-ID:20240130")).expandable).toBe(false);
    expect(preview(overrides + overrides).total).toBe(4);
  });

  it("reshapes the tail of a series from a moved RANGE=THISANDFUTURE override", () => {
    const input = overrides.replace("RECURRENCE-ID:20240102T100000Z", "RECURRENCE-ID;RANGE=THISANDFUTURE:20240102T100000Z");
    const result = preview(input);
    expect(result).toMatchObject({ expandable: true, total: 4, truncated: false });
    expect(result.instances[2]?.cancelled).toBe(true);
    expect(result.instances[3]?.recurrenceId).toBe("20240104T100000Z");
    expect(result.instances.map(i => i.start.value)).toEqual([
      "20240101T100000Z", "20240102T140000Z", "20240103T100000Z", "20240104T140000Z",
    ]);
    expect(result.instances.map(i => i.end?.value)).toEqual([
      "20240101T110000Z", "20240102T150000Z", "20240103T110000Z", "20240104T150000Z",
    ]);
  });

  it("cancels the tail of a series from a CANCELLED RANGE=THISANDFUTURE override", () => {
    const input = overrides.replace("RECURRENCE-ID:20240103T100000Z", "RECURRENCE-ID;RANGE=THISANDFUTURE:20240103T100000Z");
    const result = preview(input);
    expect(result).toMatchObject({ expandable: true, total: 4, truncated: false });
    expect(result.instances.map(i => i.cancelled)).toEqual([false, false, true, true]);
  });

  it("applies multiple moved range overrides in order and honours an override EXDATE", () => {
    const lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//EN",
      "BEGIN:VEVENT", "UID:two-moves@example.com", "DTSTAMP:20240101T000000Z",
      "DTSTART:20240101T100000Z", "DTEND:20240101T110000Z", "RRULE:FREQ=DAILY;COUNT=4", "SUMMARY:Series", "END:VEVENT",
      "BEGIN:VEVENT", "UID:two-moves@example.com", "DTSTAMP:20240101T000000Z",
      "RECURRENCE-ID;RANGE=THISANDFUTURE:20240102T100000Z", "DTSTART:20240102T140000Z", "DTEND:20240102T150000Z", "END:VEVENT",
      "BEGIN:VEVENT", "UID:two-moves@example.com", "DTSTAMP:20240101T000000Z",
      "RECURRENCE-ID;RANGE=THISANDFUTURE:20240103T100000Z", "DTSTART:20240103T090000Z", "DTEND:20240103T100000Z", "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    expect(preview(lines).instances.map(i => i.start.value)).toEqual([
      "20240101T100000Z", "20240102T140000Z", "20240103T090000Z", "20240104T090000Z",
    ]);
    const excluded = readFixture("ics", "range-thisandfuture.ics")
      .replace("DTEND:20240103T150000Z", "DTEND:20240103T150000Z\r\nEXDATE:20240104T140000Z");
    expect(preview(excluded).instances.map(i => i.start.value)).toEqual([
      "20240101T100000Z", "20240102T100000Z", "20240103T140000Z",
    ]);
  });

  it("shifts only original members through UNTIL and master exclusions", () => {
    const series = readFixture("ics", "range-thisandfuture.ics")
      .replace("COUNT=4", "UNTIL=20240105T100000Z\r\nEXDATE:20240104T100000Z");
    expect(preview(series).instances.map(i => i.start.value)).toEqual([
      "20240101T100000Z", "20240102T100000Z", "20240103T140000Z", "20240105T140000Z",
    ]);
  });

  it("refuses range overrides it cannot represent without inventing data", () => {
    const withRule = overrides.replace("RECURRENCE-ID:20240102T100000Z", "RECURRENCE-ID;RANGE=THISANDFUTURE:20240102T100000Z")
      .replace("DTEND:20240102T150000Z", "DTEND:20240102T150000Z\r\nRRULE:FREQ=WEEKLY");
    expect(preview(withRule).expandable).toBe(false);
    expect(preview(withRule).reason).toContain("RRULE");
    const cancelledAfterMove = overrides.replace("RECURRENCE-ID:20240102T100000Z", "RECURRENCE-ID;RANGE=THISANDFUTURE:20240102T100000Z")
      .replace("RECURRENCE-ID:20240103T100000Z", "RECURRENCE-ID;RANGE=THISANDFUTURE:20240103T100000Z");
    expect(preview(cancelledAfterMove).expandable).toBe(false);
    expect(preview(cancelledAfterMove).reason).toContain("cancelled RANGE override after a moved");
  });

  it("bounds large recurrence lists and total preview work", () => {
    const huge = rewrite("RDATE:" + Array(8193).fill("20240202T090000Z").join(","));
    expect(validateCalendar(huge).diagnostics.some(d => d.code === "RECURRENCE_LIST_LIMIT")).toBe(true);
    expect(preview(huge)).toMatchObject({ expandable: false, instances: [] });
    const event = weekly.match(/BEGIN:VEVENT[\s\S]+?END:VEVENT\r?\n/)![0].replace("FREQ=WEEKLY;COUNT=5;BYDAY=WE,FR", "FREQ=DAILY");
    const many = weekly.replace(/BEGIN:VEVENT[\s\S]+?(?=END:VCALENDAR)/, Array.from({ length: 110 }, (_, i) => event.replace("weekly-1", "weekly-" + i)).join(""));
    const result = inspectCalendar(many);
    expect(result.events.at(-1)?.recurrence?.reason).toContain("work limit");
    expect(result.events[0]?.recurrence?.total).toBe(1000);
  });

  it.each(["FREQ=DAILY;COUNT=1;UNTIL=20240101", "COUNT=1", "FREQ=YEARLY;BYDAY=54MO", "FREQ=WEEKLY;BYMONTHDAY=2",
    "FREQ=WEEKLY;BYDAY=-1WE", "FREQ=DAILY;INTERVAL=1e6", "FREQ=DAILY;COUNT=1;COUNT=2", "FREQ=DAILY;BYMONTH=13",
    "FREQ=DAILY;BYSETPOS=2", "FREQ=MONTHLY;BYMONTHDAY=0", "FREQ=DAILY;WKST=FOO", "FREQ=YEARLY;BYWEEKNO=2;BYDAY=-1MO"])(
    "rejects invalid %s", rule => expect(parseRruleParts(rule)).toBeNull(),
  );

  it.each(["FREQ=HOURLY;BYMINUTE=20", "FREQ=DAILY;BYHOUR=9", "FREQ=SECONDLY;BYSECOND=0"])(
    "retains unsupported %s without speculative expansion", rule => {
      const input = weeklyRule(rule);
      expect(validateCalendar(input).unsupported).toContain("RRULE_UNSUPPORTED");
      expect(preview(input)).toMatchObject({ expandable: false, instances: [] });
    },
  );
});
