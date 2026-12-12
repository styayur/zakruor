import { describe, expect, it } from "vitest";
import { compareCalendar, convertCalendar, restoreOriginal } from "../src/index.js";
import { readFixture, ICS_NAMES } from "./helpers.js";

describe("ICS to jCal", () => {
  it("converts and verifies a normal calendar", () => {
    const result = convertCalendar(readFixture("ics", "basic.ics"), { to: "jcal" });
    expect(result.ok).toBe(true);
    expect(result.status).toBe("NORMALIZED");
    expect(result.verification.performed).toBe(true);
    expect(result.verification.equivalent).toBe(true);
    const jcal = JSON.parse(result.output);
    expect(jcal[0][0]).toBe("vcalendar");
    expect(jcal[0][1].some((property: unknown[]) => property[0] === "prodid")).toBe(true);
  });

  it("marks unknown data as preserved, not understood", () => {
    const result = convertCalendar(readFixture("ics", "unknown.ics"), { to: "jcal" });
    expect(result.ok).toBe(true);
    expect(result.status).toBe("PRESERVED");
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "EXTENSION_PROPERTY")).toBe(true);
  });

  it("blocks lossy input by default", () => {
    const result = convertCalendar(readFixture("ics", "damaged.ics"), { to: "jcal" });
    expect(result.ok).toBe(false);
    expect(result.status).toBe("BLOCKED");
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "CONVERSION_LOSSY_BLOCKED")).toBe(true);
  });

  it("allows explicitly requested lossy conversion with a report", () => {
    const result = convertCalendar(readFixture("ics", "damaged.ics"), { to: "jcal", allowLossy: true });
    expect(result.ok).toBe(true);
    expect(result.status).toBe("LOSSY");
    expect(result.diagnostics.some((diagnostic) => diagnostic.status === "LOSSY")).toBe(true);
  });
});

describe("jCal to ICS", () => {
  it("converts the generated jCal fixture back to equivalent ICS", () => {
    const back = convertCalendar(readFixture("jcal", "basic.json"), { to: "ics" });
    expect(back.ok).toBe(true);
    expect(back.status).toBe("NORMALIZED");
    expect(back.output).toContain("\r\n");
    const comparison = compareCalendar(readFixture("ics", "basic.ics"), back.output);
    expect(comparison.status).toBe("EQUIVALENT");
    expect(comparison.differences).toHaveLength(0);
  });

  it("rejects structurally invalid jCal", () => {
    const result = convertCalendar(JSON.stringify([["vcalendar", [["bad"]]]]), { to: "ics" });
    expect(result.ok).toBe(false);
    expect(result.status).toBe("BLOCKED");
  });

  it("rejects unrepresentable parameter characters instead of corrupting output", () => {
    const jcal = [
      [
        "vcalendar",
        [
          ["version", {}, "text", "2.0"],
          ["prodid", {}, "text", "-//Test//EN"],
        ],
        [
          "vevent",
          [
            ["uid", {}, "text", "x"],
            ["dtstart", { tzid: ['Bad"Zone'] }, "date-time", "2024-01-01T09:00:00"],
          ],
        ],
      ],
    ];
    const result = convertCalendar(JSON.stringify(jcal), { to: "ics" });
    expect(result.ok).toBe(false);
    expect(result.status).toBe("BLOCKED");
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "JCAL_UNREPRESENTABLE_PARAM")).toBe(true);
  });
});

describe("round trips and original restoration", () => {
  const convertible = ICS_NAMES.filter((name) => name !== "damaged.ics");

  for (const name of convertible) {
    it(`round-trips ${name} through jCal without structural loss`, () => {
      const original = readFixture("ics", name === "unicode-folded.ics" ? "unicode-folded-defined.ics" : name);
      const toJcal = convertCalendar(original, { to: "jcal" });
      expect(toJcal.ok, `${name} to jcal`).toBe(true);
      const back = convertCalendar(toJcal.output, { to: "ics" });
      expect(back.ok, `${name} back to ics`).toBe(true);
      const comparison = compareCalendar(original, back.output);
      expect(["IDENTICAL", "EQUIVALENT"], `${name}: ${JSON.stringify(comparison.differences)}`).toContain(comparison.status);
    });

    it(`restores ${name} byte-for-byte`, () => {
      const bytes = new TextEncoder().encode(readFixture("ics", name));
      const restored = restoreOriginal(bytes);
      expect(restored.ok).toBe(true);
      expect(restored.bytes).toEqual(bytes);
    });
  }
});
