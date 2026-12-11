import { describe, expect, it } from "vitest";
import { inspectCalendar } from "../src/interchange/inspect.js";
import { readFixture } from "./helpers.js";

function eventByUid(uid: string) {
  const inspection = inspectCalendar(readFixture("ics", "recurring.ics"));
  const event = inspection.events.find((candidate) => candidate.uid === uid);
  if (!event) throw new Error(`event ${uid} not found`);
  return event;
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

  it("does not expand unsupported monthly rules", () => {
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
