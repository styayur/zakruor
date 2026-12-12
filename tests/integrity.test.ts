import { describe, expect, it } from "vitest";
import { compareCalendar, convertCalendar, importDiscoveryBundle, restoreOriginal } from "../src/index.js";
import { parseContentLine, parseRaw } from "../src/document/raw.js";
import { readFixture, sha256 } from "./helpers.js";

const sample = readFixture("ics", "basic.ics");
const source = readFixture("bundles", "valid-bundle.json");
const fixed = { dtstamp: "20260101T000000Z" };

describe("integrity boundaries", () => {
  it("returns exact bytes including BOM, and refuses invalid UTF-8 copies", () => {
    for (const text of [sample, sample.replaceAll("\r\n", "\n"), "\ufeff" + sample]) {
      const bytes = Buffer.from(text);
      const result = convertCalendar(bytes, { to: "ics" });
      expect(result.status).toBe("EXACT");
      expect(sha256(result.output)).toBe(sha256(bytes));
      expect(Buffer.from(result.output)).toEqual(bytes);
    }
    const broken = Buffer.from(sample);
    broken[broken.indexOf("Planning")] = 255;
    expect(convertCalendar(broken, { to: "ics" })).toMatchObject({ ok: false, output: "" });
    expect(Buffer.from(restoreOriginal(broken).bytes!)).toEqual(broken);
  });

  it("repairs a split code point for inspection without losing the source", () => {
    const text = Buffer.from(sample.replace("Planning", "会"));
    const split = text.indexOf("会") + 1;
    const bytes = Buffer.concat([text.subarray(0, split), Buffer.from("\r\n "), text.subarray(split)]);
    const raw = parseRaw(bytes);
    expect(raw.document?.text).toContain("会");
    expect(Buffer.from(raw.document!.bytes)).toEqual(bytes);
    expect(convertCalendar(bytes, { to: "ics" }).status).toBe("BLOCKED");
  });

  it("refuses resource exhaustion and invalid parameter syntax", () => {
    for (const limits of [{ maxDepth: 1 }, { maxPhysicalLines: 8 }, { maxProperties: 5 }, { maxBytes: NaN }]) {
      expect(parseRaw(sample, limits).document).toBeNull();
    }
    expect(parseContentLine('X;A="a"tail:v')).toBeNull();
    expect(parseContentLine("X;A:v")).toBeNull();
    expect(parseContentLine("X;A=1;B=2:v", { maxParameters: 1 })).toBeNull();
    expect(parseContentLine("X;A=1,2:v", { maxParameterValues: 1 })).toBeNull();
    expect(parseRaw(" " + sample).document).toBeNull();
  });

  it("compares typed values and repetition independent of property and component order", () => {
    const reorder = sample.replace(/(BEGIN:STANDARD[\s\S]*?END:STANDARD\r\n)(BEGIN:DAYLIGHT[\s\S]*?END:DAYLIGHT\r\n)/, "$2$1")
      .replace("SEQUENCE:0", "SEQUENCE:00");
    expect(compareCalendar(sample, reorder).status).toBe("EQUIVALENT");
    expect(compareCalendar(sample, sample.replace("SEQUENCE:0", "SEQUENCE:0\r\nSEQUENCE:0")).status).toBe("DIFFERENT");
    expect(compareCalendar(sample, sample.replace("SUMMARY:", "malformed\r\nSUMMARY:")).status).toBe("FAILED");
  });

  it("withholds lossy data and records the exact authorization", () => {
    const refused = importDiscoveryBundle(source, fixed);
    expect(refused).toMatchObject({ ok: false, status: "BLOCKED", ics: undefined });
    expect(refused.excluded?.map(e => e.id)).toEqual(["e_10000004"]);
    const accepted = importDiscoveryBundle(source, { ...fixed, allowLossy: true });
    expect(accepted.ics?.text).toContain("BEGIN:VTIMEZONE");
    expect(accepted.diagnostics.find(d => d.code === "LOSSY_AUTHORIZED")?.message).toContain(sha256(source));
  });

  it("blocks broken edges, duplicate IDs and altered payloads even with explicit loss consent", () => {
    for (const group of ["resources", "eventCandidates", "coverage", "evidence", "originals"]) {
      const b = JSON.parse(source);
      b[group].push(b[group][0]);
      expect(importDiscoveryBundle(b, { ...fixed, allowLossy: true }).ics).toBeUndefined();
    }
    for (const [group, key, value] of [
      ["coverage", "resourceId", "r_2b3c4d5e"], ["evidence", "candidateId", "e_10000003"],
      ["eventCandidates", "evidenceId", "ev_10000002"], ["originals", "size", 12],
      ["resources", "sha256", "0".repeat(64)], ["eventCandidates", "title", "https://example.org/?jwt=hidden"],
    ] as const) {
      const b = JSON.parse(source);
      b[group][0][key] = value;
      const result = importDiscoveryBundle(b, { ...fixed, allowLossy: true });
      expect(result.status).toBe("BLOCKED");
      expect(JSON.stringify(result)).not.toContain("hidden");
    }
    const b = JSON.parse(source);
    b.originals[0].data += "\n";
    expect(importDiscoveryBundle(b).diagnostics.some(d => d.code === "BUNDLE_ORIGINAL_INVALID_BASE64")).toBe(true);
  });

  it("never invents a UID for a detached instance or shifts offset recurrence dates", () => {
    const b = JSON.parse(source);
    const c = b.eventCandidates[1];
    b.eventCandidates = [c];
    b.evidence = [b.evidence[1]];
    c.recurrenceId = "2024-06-01T08:00:00Z";
    const orphan = importDiscoveryBundle(b, fixed);
    expect(orphan.ics).toBeUndefined();
    expect(orphan.excluded?.[0]?.code).toBe("BUNDLE_UNSAFE_RECURRENCE_ID");
    delete c.recurrenceId;
    c.timeSemantics = "offset";
    c.start = { kind: "date-time", value: "2024-03-31T00:30:00+02:00", offset: "+02:00" };
    delete c.end;
    expect(importDiscoveryBundle(b, fixed).ics?.text).toContain("DTSTART:20240330T223000Z");
    for (const line of ["RRULE:FREQ=MONTHLY;COUNT=3", "RDATE:20240331T223000Z", "EXDATE:20240330T223000Z"]) {
      c.fields = { icalProperties: [line] };
      const refused = importDiscoveryBundle(b, fixed);
      expect(refused.ics).toBeUndefined();
      expect(refused.excluded?.[0]?.code).toBe("BUNDLE_UNSAFE_FIELDS");
    }
  });

  it("checks seeded graph permutations and rejects any missing candidate edge", () => {
    let seed = 0x72655545;
    const next = () => seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    for (let i = 0; i < 48; i++) {
      const b = JSON.parse(source);
      for (const records of [b.resources, b.eventCandidates, b.coverage, b.evidence]) {
        records.push(...records.splice(0, next() % records.length));
      }
      const projection = importDiscoveryBundle(b, { ...fixed, allowLossy: true });
      expect(projection.ics?.included.slice().sort()).toEqual(["e_10000001", "e_10000002", "e_10000003", "e_10000005", "e_10000006"]);
      expect(projection.excluded?.map(e => e.id)).toEqual(["e_10000004"]);
      const c = b.eventCandidates[next() % b.eventCandidates.length];
      const key = (next() >>> 16) % 2 === 0 ? "resourceId" : "evidenceId";
      c[key] = c[key].replace(/[0-9a-f]{8}$/, "deadbeef");
      expect(importDiscoveryBundle(b, { ...fixed, allowLossy: true }).ics).toBeUndefined();
    }
  });

  it("rejects deep or duplicate JSON and never echoes untrusted extension metadata", () => {
    expect(importDiscoveryBundle(source.replace('"schema"', '"schema":1,"schema"')).ok).toBe(false);
    expect(importDiscoveryBundle(source.replace('"schema"', '"future":' + "[".repeat(1000) + "]".repeat(1000) + ',"schema"')).ok).toBe(false);
    const b = JSON.parse(source);
    b.generator.link = "https://example.org/?token=synthetic";
    b.warnings = [{ id: b.generator.link, code: "warning", message: "test" }];
    b.coverage[0].dateWindow = { unexpected: true };
    const report = importDiscoveryBundle(b);
    expect(JSON.stringify(report)).not.toContain("synthetic");
    expect(report.diagnostics.filter(d => d.code === "BUNDLE_UNKNOWN_FIELD")).toHaveLength(3);
    b.eventCandidates[0].title = JSON.stringify({ refresh_token: "synthetic" });
    expect(importDiscoveryBundle(b, { allowLossy: true }).ics).toBeUndefined();
    expect(convertCalendar('["vcalendar",[],[]]', { to: "jcal" }).ok).toBe(false);
    expect(convertCalendar(sample, { to: "jcal", limits: { maxBytes: 1000 } }).ok).toBe(false);
  });

  it("bounds deterministic malformed input and preserves generated Unicode", () => {
    let state = 0x55457265;
    const next = () => state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    for (let i = 0; i < 64; i++) {
      const title = Array.from({ length: 12 }, () => ["会", "🔎", "\\,", "\\;", "A", "\\n"][next() % 6]).join("");
      const bytes = Buffer.from(sample.replace("Planning", title));
      expect(sha256(restoreOriginal(bytes).bytes!)).toBe(sha256(bytes));
      expect(convertCalendar(bytes, { to: "jcal" }).verification.equivalent).toBe(true);
      const start = next() % bytes.length;
      bytes.fill(255, start, Math.min(bytes.length, start + 2));
      expect(convertCalendar(bytes, { to: "ics" }).output).toBe("");
      expect(convertCalendar("[".repeat(100 + i), { to: "ics" }).ok).toBe(false);
    }
  });
});
