import { describe, expect, it } from "vitest";
import { addDays, civilSeconds, formatDuration, formatTime, parseDuration, parseTime, wallKey } from "../src/domain/time.js";

describe("parseTime", () => {
  it("parses DATE values", () => {
    const parsed = parseTime("20240501");
    expect(parsed.ok).toBe(true);
    expect(parsed.time).toMatchObject({ kind: "date", year: 2024, month: 5, day: 1, hour: 0 });
  });

  it("parses floating DATE-TIME values", () => {
    const parsed = parseTime("20240501T093000");
    expect(parsed.time).toMatchObject({ kind: "floating", hour: 9, minute: 30, second: 0 });
  });

  it("parses zoned DATE-TIME values", () => {
    const parsed = parseTime("20240501T093000", "Europe/Berlin");
    expect(parsed.time).toMatchObject({ kind: "zoned", tzid: "Europe/Berlin" });
  });

  it("parses UTC DATE-TIME values", () => {
    expect(parseTime("20240501T073000Z").time).toMatchObject({ kind: "utc" });
  });

  it("parses numeric offsets without converting them to a zone", () => {
    const parsed = parseTime("20240501T093000+0230");
    expect(parsed.time).toMatchObject({ kind: "offset", offsetMinutes: 150 });
  });

  it("rejects impossible dates and times", () => {
    expect(parseTime("20240231").ok).toBe(false);
    expect(parseTime("20241301").ok).toBe(false);
    expect(parseTime("20240101T250000").ok).toBe(false);
    expect(parseTime("2024-01-01").ok).toBe(false);
  });

  it("rejects TZID on DATE and UTC values", () => {
    expect(parseTime("20240501", "Europe/Berlin").ok).toBe(false);
    expect(parseTime("20240501T093000Z", "Europe/Berlin").ok).toBe(false);
  });

  it("formats back to iCalendar lexical form", () => {
    expect(formatTime(parseTime("20240501").time!)).toBe("20240501");
    expect(formatTime(parseTime("20240501T073000Z").time!)).toBe("20240501T073000Z");
    expect(wallKey(parseTime("20240501T073000Z").time!)).toBe("20240501T073000");
  });
});

describe("durations", () => {
  it("parses and formats durations", () => {
    expect(parseDuration("PT45M").seconds).toBe(2700);
    expect(parseDuration("P1D").seconds).toBe(86400);
    expect(parseDuration("P1W").seconds).toBe(604800);
    expect(parseDuration("-PT2H").seconds).toBe(-7200);
    expect(formatDuration(2700)).toBe("PT45M");
    expect(formatDuration(90000)).toBe("P1DT1H");
  });

  it("rejects malformed durations", () => {
    expect(parseDuration("45M").ok).toBe(false);
    expect(parseDuration("P").ok).toBe(false);
    expect(parseDuration("P1DT").ok).toBe(false);
  });
});

describe("civil arithmetic", () => {
  it("adds days without timezone conversion", () => {
    const start = parseTime("20240331T093000", "Europe/Berlin").time!;
    const next = addDays(start, 1);
    expect(next).toMatchObject({ year: 2024, month: 4, day: 1, hour: 9, minute: 30, tzid: "Europe/Berlin" });
    expect(civilSeconds(next) - civilSeconds(start)).toBe(86400);
  });
});
