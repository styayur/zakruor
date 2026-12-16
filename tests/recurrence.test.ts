import { describe, expect, it } from "vitest";
import { inspectCalendar } from "../src/interchange/inspect.js";
import { readFixture } from "./helpers.js";

function eventByUid(uid: string) {
  const inspection = inspectCalendar(readFixture("ics", "recurring.ics"));
  const event = inspection.events.find((candidate) => candidate.uid === uid);
  if (!event) throw new Error(`event ${uid} not found`);
  return event;
}

function complexEventByUid(uid: string) {
  const inspection = inspectCalendar(readFixture("ics", "recurrence-complex.ics"));
  const event = inspection.events.find((candidate) => candidate.uid === uid);
  if (!event) throw new Error(`event ${uid} not found`);
  return event;
}

function complexStarts(uid: string) {
  const event = complexEventByUid(uid);
  if (!event.recurrence?.expandable) throw new Error(`event ${uid} did not expand`);
  return event.recurrence.instances.map((instance) => instance.start.value);
}

describe("recurrence expansion", () => {
  it("expands weekly BYDAY rules with COUNT", () => {
    const event = eventByUid("weekly-1@example.com");
    expect(event.recurrence?.expandable).toBe(true);
    expect(event.recurrence?.total).toBe(5);
    expect(event.recurrence?.instances.map((instance) => instance.start.value)).toEqual([
      "20240103T140000Z",
      "20240105T140000Z",
      "20240110T140000Z",
      "20240112T140000Z",
      "20240117T140000Z",
    ]);
  });

  it("expands all-day daily rules with UNTIL", () => {
    const event = eventByUid("daily-until-1@example.com");
    expect(event.recurrence?.total).toBe(5);
    expect(event.recurrence?.instances[0]?.start.kind).toBe("date");
    expect(event.recurrence?.instances.at(-1)?.start.value).toBe("20240105");
  });

  it("keeps wall-clock time across the DST boundary", () => {
    const inspection = inspectCalendar(readFixture("ics", "dst-boundary.ics"));
    const event = inspection.events[0]!;
    expect(event.recurrence?.total).toBe(10);
    const times = event.recurrence!.instances.map((instance) => instance.start.value);
    expect(times[0]).toBe("20240325T090000");
    expect(times[6]).toBe("20240331T090000");
    expect(times[9]).toBe("20240403T090000");
  });

  it("applies modified and cancelled instance overrides", () => {
    const inspection = inspectCalendar(readFixture("ics", "recurrences-overrides.ics"));
    const series = inspection.events.find((event) => event.uid === "series-1@example.com" && event.recurring)!;
    expect(series.recurrence?.total).toBe(4);
    expect(series.recurrence?.overrides).toBe(2);
    expect(series.recurrence?.cancelled).toBe(1);
    const moved = series.recurrence!.instances.find((instance) => instance.start.value === "20240102T140000Z");
    expect(moved).toBeDefined();
    const cancelled = series.recurrence!.instances.find((instance) => instance.cancelled);
    expect(cancelled?.start.value).toBe("20240103T100000Z");
  });

  it("applies EXDATE and merges RDATE without duplicating instances", () => {
    const inspection = inspectCalendar(readFixture("ics", "rdate-exdate.ics"));
    const event = inspection.events[0]!;
    const starts = event.recurrence!.instances.map((instance) => instance.start.value);
    expect(event.recurrence?.total).toBe(6);
    expect(starts).not.toContain("20240208T090000Z");
    expect(starts).toContain("20240301T090000Z");
    expect(starts.filter((value) => value === "20240215T090000Z")).toHaveLength(1);
  });

  it("expands monthly rules and never counts a month without the start day", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Test//EN",
      "BEGIN:VEVENT",
      "UID:monthly-1@example.com",
      "DTSTAMP:20240101T000000Z",
      "DTSTART:20240131T100000Z",
      "RRULE:FREQ=MONTHLY;COUNT=3",
      "SUMMARY:Monthly",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const inspection = inspectCalendar(ics);
    const event = inspection.events[0]!;
    expect(event.recurrence?.expandable).toBe(true);
    expect(event.recurrence?.instances.map((instance) => instance.start.value)).toEqual([
      "20240131T100000Z",
      "20240331T100000Z",
      "20240531T100000Z",
    ]);
  });

  it("retains a rule part it cannot expand", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Test//EN",
      "BEGIN:VEVENT",
      "UID:hourly-part@example.com",
      "DTSTAMP:20240101T000000Z",
      "DTSTART:20240101T100000Z",
      "RRULE:FREQ=DAILY;BYHOUR=9;COUNT=3",
      "SUMMARY:Time-of-day part",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const inspection = inspectCalendar(ics);
    const event = inspection.events[0]!;
    expect(event.recurrence?.expandable).toBe(false);
    expect(event.recurrence?.instances).toHaveLength(0);
    const diagnostic = inspection.diagnostics.find((entry) => entry.code === "RECURRENCE_NOT_EXPANDED");
    expect(diagnostic).toBeDefined();
    expect(diagnostic?.status).toBe("PRESERVED");
  });

  it("refuses to compare UNTIL with a different time semantics", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Test//EN",
      "BEGIN:VEVENT",
      "UID:mixed-until@example.com",
      "DTSTAMP:20240101T000000Z",
      "DTSTART;TZID=Europe/Berlin:20240101T090000",
      "RRULE:FREQ=DAILY;UNTIL=20240105T080000Z",
      "SUMMARY:Mixed until",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const inspection = inspectCalendar(ics);
    const diagnostic = inspection.diagnostics.find((entry) => entry.code === "RECURRENCE_NOT_EXPANDED");
    expect(diagnostic?.message).toContain("UNTIL");
  });
});

describe("recurrence expansion of monthly and yearly rules", () => {
  it("selects the last weekday of each month with negative BYSETPOS", () => {
    expect(complexStarts("last-weekday@example.com")).toEqual([
      "20240131T090000Z",
      "20240229T090000Z",
      "20240329T090000Z",
      "20240430T090000Z",
      "20240531T090000Z",
      "20240628T090000Z",
    ]);
  });

  it("skips months without the requested day without consuming COUNT", () => {
    expect(complexStarts("month-end@example.com")).toEqual([
      "20240131T120000Z",
      "20240331T120000Z",
      "20240531T120000Z",
      "20240731T120000Z",
    ]);
  });

  it("applies ordinal BYDAY, EXDATE exclusion and RDATE replacement together", () => {
    expect(complexStarts("second-tuesday@example.com")).toEqual([
      "20240109T100000Z",
      "20240220T100000Z",
      "20240312T100000Z",
    ]);
  });

  it("expands BYWEEKNO with BYDAY against ISO week numbering", () => {
    expect(complexStarts("iso-week@example.com")).toEqual([
      "20240513T080000Z",
      "20250512T080000Z",
      "20260511T080000Z",
    ]);
  });

  it("expands positive and negative BYYEARDAY within each year", () => {
    expect(complexStarts("year-boundary@example.com")).toEqual([
      "20240101T000000Z",
      "20241231T000000Z",
      "20250101T000000Z",
      "20251231T000000Z",
    ]);
  });

  it("ignores invalid leap-day occurrences without consuming COUNT", () => {
    expect(complexStarts("leap-day@example.com")).toEqual([
      "20240229T100000Z",
      "20280229T100000Z",
      "20320229T100000Z",
    ]);
  });

  it("keeps wall-clock time for a floating monthly series", () => {
    expect(complexStarts("floating-monthly@example.com")).toEqual([
      "20240115T093000",
      "20240215T093000",
      "20240315T093000",
    ]);
  });
});
