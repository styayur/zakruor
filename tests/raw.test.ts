import { describe, expect, it } from "vitest";
import { parseRaw, restoreOriginal, unfoldLines, getProperty, getProperties } from "../src/document/raw.js";
import { sha256Hex } from "../src/document/sha256.js";
import { readFixture, readFixtureBytes, sha256, ICS_NAMES, fixture } from "./helpers.js";

describe("sha256", () => {
  it("matches the known vector for 'abc'", () => {
    expect(sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
  it("matches node crypto across fixtures", () => {
    for (const name of ICS_NAMES) {
      const bytes = readFixtureBytes("ics", name);
      expect(sha256Hex(bytes)).toBe(sha256(bytes));
    }
  });
});

describe("raw parser", () => {
  it("parses components and properties", () => {
    const parsed = parseRaw(readFixture("ics", "basic.ics"));
    expect(parsed.document).not.toBeNull();
    const root = parsed.document!.components[0]!;
    expect(root.name).toBe("VCALENDAR");
    expect(getProperty(root, "VERSION")?.value).toBe("2.0");
    const event = root.components.find((component) => component.name === "VEVENT")!;
    expect(event).toBeDefined();
    expect(getProperty(event, "SUMMARY")?.value).toBe("Planning meeting");
    expect(getProperty(event, "DTSTART")?.params[0]?.values[0]?.value).toBe("America/New_York");
    expect(parsed.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toHaveLength(0);
  });

  it("records the original SHA-256", () => {
    const bytes = readFixtureBytes("ics", "basic.ics");
    const parsed = parseRaw(bytes);
    expect(parsed.document!.sha256).toBe(sha256(bytes));
    expect(parsed.document!.bytes.byteLength).toBe(bytes.byteLength);
  });

  it("restores the original bytes exactly for every fixture", () => {
    for (const name of ICS_NAMES) {
      const bytes = readFixtureBytes("ics", name);
      const parsed = parseRaw(bytes);
      expect(parsed.document, name).not.toBeNull();
      expect(restoreOriginal(parsed.document!), name).toEqual(bytes);
    }
  });

  it("unfolds CRLF continuation lines and preserves Unicode", () => {
    const text = readFixture("ics", "unicode-folded.ics");
    expect(text).toContain("\r\n");
    const { lines, continuations } = unfoldLines(text);
    expect(continuations).toBeGreaterThan(0);
    const summary = lines.find((line) => line.text.startsWith("SUMMARY:"));
    expect(summary!.text).toContain("会议");
    const parsed = parseRaw(text);
    expect(parsed.document!.lineEnding).toBe("\r\n");
    const event = parsed.document!.components[0]!.components[0]!;
    expect(getProperty(event, "SUMMARY")!.value).toContain("Quarterly review – 会议");
  });

  it("reports invalid physical lines without discarding the rest", () => {
    const parsed = parseRaw(readFixture("ics", "damaged.ics"));
    expect(parsed.document).not.toBeNull();
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.code === "PARSE_INVALID_LINE")).toBe(true);
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.status === "LOSSY")).toBe(true);
    expect(parsed.document!.components[0]!.components.some((component) => component.name === "VEVENT")).toBe(true);
  });

  it("blocks binary input", () => {
    const parsed = parseRaw(new Uint8Array([66, 69, 71, 73, 78, 0, 58]));
    expect(parsed.document).toBeNull();
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.code === "BINARY_INPUT")).toBe(true);
  });

  it("enforces the byte size limit", () => {
    const parsed = parseRaw(readFixture("ics", "basic.ics"), { maxBytes: 10 });
    expect(parsed.document).toBeNull();
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.code === "RESOURCE_LIMIT")).toBe(true);
  });

  it("enforces the component count limit", () => {
    const text = readFixture("ics", "basic.ics");
    const parsed = parseRaw(text, { maxComponents: 2 });
    expect(parsed.document).toBeNull();
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.code === "COMPONENT_LIMIT")).toBe(true);
  });

  it("enforces the line length limit", () => {
    const text = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:x\r\nDESCRIPTION:${"a".repeat(500)}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
    const parsed = parseRaw(text, { maxLineBytes: 100 });
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.code === "LINE_LIMIT")).toBe(true);
  });

  it("detects mirrored END names", () => {
    const text = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VTODO\r\nEND:VCALENDAR\r\n";
    const parsed = parseRaw(text);
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.code === "PARSE_UNBALANCED_END")).toBe(true);
  });

  it("flags documents without VCALENDAR", () => {
    const parsed = parseRaw("BEGIN:VEVENT\r\nUID:x\r\nEND:VEVENT\r\n");
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.code === "PARSE_NO_CALENDAR")).toBe(true);
  });

  it("preserves the exact source file path helper", () => {
    expect(fixture("ics", "basic.ics").endsWith("fixtures/ics/basic.ics") || fixture("ics", "basic.ics").endsWith("fixtures\\ics\\basic.ics")).toBe(true);
  });
});

describe("stress fixtures", () => {
  it("parses a large but valid calendar (2,000 attendees) and restores it", () => {
    const bytes = readFixtureBytes("ics", "huge-attendee.ics");
    const parsed = parseRaw(bytes);
    expect(parsed.document).not.toBeNull();
    expect(parsed.diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toHaveLength(0);
    const event = parsed.document!.components[0]!.components[0]!;
    expect(event.name).toBe("VEVENT");
    expect(getProperties(event, "ATTENDEE")).toHaveLength(2000);
    expect(restoreOriginal(parsed.document!)).toEqual(bytes);
  });

  it("reports an oversized line as an error and keeps the rest recoverable", () => {
    const bytes = readFixtureBytes("ics", "malicious.ics");
    const parsed = parseRaw(bytes);
    expect(parsed.document).not.toBeNull();
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.code === "LINE_LIMIT" && diagnostic.severity === "error")).toBe(true);
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.code === "PARSE_DATA_DROPPED")).toBe(true);
    expect(restoreOriginal(parsed.document!)).toEqual(bytes);
  });

  it("refuses component nesting beyond the depth limit", () => {
    const parsed = parseRaw(readFixtureBytes("ics", "deep-nesting.ics"));
    expect(parsed.document).toBeNull();
    expect(parsed.diagnostics.some((diagnostic) => diagnostic.code === "DEPTH_LIMIT")).toBe(true);
  });
});
