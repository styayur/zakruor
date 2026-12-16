import { describe, expect, it } from "vitest";
import { inspectCalendar } from "../src/interchange/inspect.js";
import { validateCalendar } from "../src/validation/validate.js";
import { readFixture } from "./helpers.js";

describe("semantic inspection", () => {
  it("classifies time semantics without converting to JS Date", () => {
    const inspection = inspectCalendar(readFixture("ics", "utc-floating.ics"));
    const utc = inspection.events.find((event) => event.uid === "utc-1@example.com")!;
    const floating = inspection.events.find((event) => event.uid === "floating-1@example.com")!;
    expect(utc.start).toMatchObject({ kind: "utc", utcInstant: "20240701T120000Z" });
    expect(floating.start).toMatchObject({ kind: "floating" });
    expect(floating.start?.utcInstant).toBeUndefined();
    expect(inspection.diagnostics.some((diagnostic) => diagnostic.code === "FLOATING_TIME")).toBe(true);
  });

  it("tracks custom VTIMEZONE definitions and references", () => {
    const inspection = inspectCalendar(readFixture("ics", "timezone-custom.ics"));
    expect(inspection.calendar?.timezones).toEqual([
      { tzid: "Custom/Office", hasDefinition: true, observances: 1, standard: "OFFICE", daylight: undefined, referenced: true },
    ]);
    expect(inspection.events[0]?.start?.timezone).toBe("Custom/Office");
  });

  it("reports STANDARD and DAYLIGHT TZNAME values", () => {
    const inspection = inspectCalendar(readFixture("ics", "basic.ics"));
    expect(inspection.calendar?.timezones).toEqual([
      { tzid: "America/New_York", hasDefinition: true, observances: 2, standard: "EST", daylight: "EDT", referenced: true },
    ]);
  });

  it("preserves unknown properties and components", () => {
    const inspection = inspectCalendar(readFixture("ics", "unknown.ics"));
    const event = inspection.events[0]!;
    expect(event.extensionProperties).toEqual(expect.arrayContaining(["X-VENDOR-ID", "X-VENDOR-PRIORITY"]));
    expect(event.unknownProperties).toContain("SOMEFUTUREPROP");
    expect(inspection.calendar?.unknownComponents).toContain("VUNKNOWN");
    expect(inspection.capabilities.preserved.length).toBeGreaterThan(0);
  });

  it("counts VALARM components", () => {
    const inspection = inspectCalendar(readFixture("ics", "valarm.ics"));
    expect(inspection.events[0]?.alarms).toBe(2);
  });

  it("warns when a TZID has no VTIMEZONE", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Test//EN",
      "BEGIN:VEVENT",
      "UID:tz-missing@example.com",
      "DTSTAMP:20240101T000000Z",
      "DTSTART;TZID=Unknown/Zone:20240101T090000",
      "SUMMARY:Missing zone",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const inspection = inspectCalendar(ics);
    expect(inspection.diagnostics.some((diagnostic) => diagnostic.code === "TZID_WITHOUT_VTIMEZONE")).toBe(true);
    expect(inspection.events[0]?.start?.kind).toBe("zoned");
  });

  it("detects duplicate event identities", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Test//EN",
      "BEGIN:VEVENT",
      "UID:dup@example.com",
      "DTSTAMP:20240101T000000Z",
      "DTSTART:20240101T090000Z",
      "SUMMARY:One",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:dup@example.com",
      "DTSTAMP:20240101T000000Z",
      "DTSTART:20240101T090000Z",
      "SUMMARY:Two",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const inspection = inspectCalendar(ics);
    expect(inspection.diagnostics.some((diagnostic) => diagnostic.code === "DUPLICATE_EVENT_IDENTITY")).toBe(true);
  });

  it("rejects events with both DTEND and DURATION", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Test//EN",
      "BEGIN:VEVENT",
      "UID:both@example.com",
      "DTSTAMP:20240101T000000Z",
      "DTSTART:20240101T090000Z",
      "DTEND:20240101T100000Z",
      "DURATION:PT1H",
      "SUMMARY:Invalid",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const result = validateCalendar(ics);
    expect(result.valid).toBe(false);
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "DTEND_AND_DURATION")).toBe(true);
  });

  it("flags invalid DTSTART values", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//Test//EN",
      "BEGIN:VEVENT",
      "UID:bad-date@example.com",
      "DTSTAMP:20240101T000000Z",
      "DTSTART:20241301T090000Z",
      "SUMMARY:Bad date",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");
    const result = validateCalendar(ics);
    expect(result.valid).toBe(false);
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "INVALID_TIME_VALUE")).toBe(true);
  });

  it("accepts a valid basic calendar", () => {
    const result = validateCalendar(readFixture("ics", "basic.ics"));
    expect(result.valid).toBe(true);
    expect(result.counts.error).toBe(0);
    expect(result.calendar?.events).toHaveLength(1);
  });

  it("does not claim a damaged document is valid", () => {
    const result = validateCalendar(readFixture("ics", "damaged.ics"));
    expect(result.valid).toBe(false);
  });
});
