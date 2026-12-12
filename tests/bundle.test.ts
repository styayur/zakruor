import { describe, expect, it } from "vitest";
import { importDiscoveryBundle, validateCalendar } from "../src/index.js";
import { readFixture } from "./helpers.js";

function loadBundle(): Record<string, any> {
  return JSON.parse(readFixture("bundles", "valid-bundle.json"));
}

describe("Purqiek Discovery Bundle import", () => {
  it("imports a valid bundle and generates reviewed ICS", () => {
    const result = importDiscoveryBundle(readFixture("bundles", "valid-bundle.json"), { allowLossy: true });
    expect(result.ok).toBe(true);
    expect(result.schema).toBe("purqiek-discovery/1");
    expect(result.counts.resources).toBe(3);
    expect(result.counts.eventCandidates).toBe(6);
    expect(result.ics?.eventCount).toBe(5);
    expect(result.ics?.included).toHaveLength(5);
    expect(result.ics?.excluded.map((entry) => entry.id)).toEqual(["e_10000004"]);
    const validation = validateCalendar(result.ics!.text);
    expect(validation.valid).toBe(true);
    expect(validation.calendar?.events).toHaveLength(5);
  });

  it("keeps cancelled status and explicit provenance", () => {
    const result = importDiscoveryBundle(readFixture("bundles", "valid-bundle.json"), { allowLossy: true });
    expect(result.ics!.text).toContain("STATUS:CANCELLED");
    expect(result.ics!.text).toContain("X-PURQIEK-GENERATED:1");
    expect(result.ics!.text).toContain("X-PURQIEK-RESOURCE:r_1a2b3c4d");
  });

  it("does not leak sensitive source URLs into generated calendars", () => {
    const result = importDiscoveryBundle(readFixture("bundles", "valid-bundle.json"), { allowLossy: true });
    expect(result.ics!.text).not.toContain("SECRET_TOKEN");
    expect(result.ics!.text).not.toContain("webcal://");
    expect(result.ics!.text).not.toMatch(/https?:\/\//);
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "BUNDLE_SENSITIVE_URL")).toBe(true);
  });

  it("refuses an unsupported schema version", () => {
    const result = importDiscoveryBundle(readFixture("bundles", "unsupported-schema.json"));
    expect(result.ok).toBe(false);
    expect(result.status).toBe("BLOCKED");
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "BUNDLE_SCHEMA_UNSUPPORTED")).toBe(true);
  });

  it("refuses a corrupt bundle whose original hash does not match", () => {
    const result = importDiscoveryBundle(readFixture("bundles", "corrupt-bundle.json"));
    expect(result.ok).toBe(false);
    expect(result.status).toBe("BLOCKED");
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "BUNDLE_ORIGINAL_HASH_MISMATCH")).toBe(true);
  });

  it("refuses malformed JSON", () => {
    const result = importDiscoveryBundle("{ not json");
    expect(result.ok).toBe(false);
    expect(result.diagnostics[0]?.code).toBe("BUNDLE_INVALID_JSON");
  });

  it("excludes zoned candidates without a timezone", () => {
    const bundle = loadBundle();
    bundle.eventCandidates[1].start = { kind: "date-time", value: "2024-06-01T09:00:00" };
    bundle.eventCandidates[1].end = undefined;
    const result = importDiscoveryBundle(JSON.stringify(bundle), { allowLossy: true });
    expect(result.ics!.excluded.some((entry) => entry.id === "e_10000002")).toBe(true);
    expect(result.ics!.text).not.toContain("e_10000002");
  });

  it("excludes candidates whose semantics are unknown even if a time shape exists", () => {
    const bundle = loadBundle();
    bundle.eventCandidates[4].timeSemantics = "unknown";
    const result = importDiscoveryBundle(JSON.stringify(bundle), { allowLossy: true });
    expect(result.ics!.excluded.some((entry) => entry.id === "e_10000005")).toBe(true);
  });

  it("records unknown top-level fields instead of silently absorbing them", () => {
    const bundle = loadBundle();
    bundle.futureField = { anything: true };
    const result = importDiscoveryBundle(JSON.stringify(bundle), { allowLossy: true });
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "BUNDLE_UNKNOWN_FIELD")).toBe(true);
  });

  it("preserves all-day and floating semantics in generated ICS", () => {
    const result = importDiscoveryBundle(readFixture("bundles", "valid-bundle.json"), { allowLossy: true });
    expect(result.ics!.text).toContain("DTSTART;VALUE=DATE:20240610");
    expect(result.ics!.text).toMatch(/DTSTART:20240612T180000/);
    expect(result.ics!.text).not.toMatch(/DTSTART:20240612T180000Z/);
  });

  it("reports unread resources without inventing their contents", () => {
    const result = importDiscoveryBundle(readFixture("bundles", "valid-bundle.json"), { allowLossy: true });
    expect(result.diagnostics.some((diagnostic) => diagnostic.code === "BUNDLE_UNREAD_RESOURCES")).toBe(true);
    expect(result.resources.find((resource) => resource.id === "r_3c4d5e6f")?.contentAccess).toBe("not-read");
  });

  it("can inspect a bundle without generating a calendar", () => {
    const result = importDiscoveryBundle(readFixture("bundles", "valid-bundle.json"), { generateIcs: false });
    expect(result.ics).toBeUndefined();
    expect(result.candidates).toHaveLength(6);
  });
});
