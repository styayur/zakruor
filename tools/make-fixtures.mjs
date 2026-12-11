#!/usr/bin/env node
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { convertCalendar } from "../dist/index.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixtures = join(root, "fixtures");

function sha256(data) {
  return createHash("sha256").update(data).digest("hex");
}

function fold(rawLine) {
  const bytes = new TextEncoder().encode(rawLine);
  if (bytes.byteLength <= 75) return rawLine;
  const folds = [];
  let current = "";
  let currentBytes = 0;
  let limit = 75;
  for (const char of rawLine) {
    const size = new TextEncoder().encode(char).byteLength;
    if (currentBytes + size > limit) {
      folds.push(current);
      current = char;
      currentBytes = size;
      limit = 74;
    } else {
      current += char;
      currentBytes += size;
    }
  }
  folds.push(current);
  return folds.map((folded, index) => (index === 0 ? folded : ` ${folded}`)).join("\r\n");
}

const basic = readFileSync(join(fixtures, "ics", "basic.ics"), "utf8");
const unicode = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "PRODID:-//Example Corp//Calendar 1.0//EN",
  "BEGIN:VEVENT",
  "UID:unicode-1@example.com",
  "DTSTAMP:20240102T101500Z",
  "DTSTART;TZID=Asia/Shanghai:20240210T100000",
  "DTEND;TZID=Asia/Shanghai:20240210T113000",
  "SUMMARY:Quarterly review – 会议 with international guests from across the region and beyond",
  "DESCRIPTION:第一行\\n第二行 with a comma\\, a semicolon\\; and a backslash\\\\ inside the text value.",
  "LOCATION:Zoom",
  "END:VEVENT",
  "END:VCALENDAR",
]
  .map(fold)
  .join("\r\n")
  .concat("\r\n");
writeFileSync(join(fixtures, "ics", "unicode-folded.ics"), unicode, "utf8");

const jsonConversion = convertCalendar(basic, { to: "jcal" });
if (!jsonConversion.ok) throw new Error(`jcal fixture conversion failed: ${JSON.stringify(jsonConversion.diagnostics)}`);
mkdirSync(join(fixtures, "jcal"), { recursive: true });
writeFileSync(join(fixtures, "jcal", "basic.json"), jsonConversion.output, "utf8");

const basicBytes = readFileSync(join(fixtures, "ics", "basic.ics"));
const basicB64 = basicBytes.toString("base64");
const basicSha = sha256(basicBytes);

const bundle = {
  schema: "purqiek-discovery/1",
  generator: { name: "purqiek", version: "0.1.0" },
  createdAt: "2024-06-01T12:00:00Z",
  resources: [
    {
      id: "r_1a2b3c4d",
      resourceType: "calendar-file",
      detectionMethod: "link",
      title: "Example calendar",
      sourceUrl: "https://example.com/cal/basic.ics",
      sourceKind: "url",
      pageUrl: "https://example.com/events",
      contentAccess: "parsed",
      sha256: basicSha,
      size: basicBytes.byteLength,
      coverageId: "c_11111111",
    },
    {
      id: "r_2b3c4d5e",
      resourceType: "structured-event-collection",
      detectionMethod: "json-ld",
      title: "Conference page",
      pageUrl: "https://example.com/conference",
      sourceKind: "page",
      contentAccess: "parsed",
      coverageId: "c_22222222",
    },
    {
      id: "r_3c4d5e6f",
      resourceType: "calendar-feed",
      detectionMethod: "webcal-link",
      title: "Private subscription",
      sourceUrl: "webcal://example.com/private.ics?token=SECRET_TOKEN",
      sourceKind: "url",
      pageUrl: "https://example.com/private",
      contentAccess: "not-read",
      sensitiveUrl: true,
      coverageId: "c_33333333",
    },
  ],
  eventCandidates: [
    {
      id: "e_10000001",
      resourceId: "r_1a2b3c4d",
      uid: "basic-1@example.com",
      title: "Planning meeting",
      start: { kind: "date-time", value: "2024-03-10T09:00:00", timezone: "America/New_York" },
      end: { kind: "date-time", value: "2024-03-10T10:00:00", timezone: "America/New_York" },
      timeSemantics: "zoned",
      evidenceId: "ev_10000001",
      detector: { name: "ics", version: "0.1.0" },
      status: "confirmed",
      warnings: [],
    },
    {
      id: "e_10000002",
      resourceId: "r_2b3c4d5e",
      title: "Conference day",
      start: { kind: "date-time", value: "2024-06-01T09:00:00Z" },
      end: { kind: "date-time", value: "2024-06-01T17:00:00Z" },
      timeSemantics: "utc",
      evidenceId: "ev_10000002",
      detector: { name: "json-ld", version: "0.1.0" },
      status: "confirmed",
      warnings: [],
    },
    {
      id: "e_10000003",
      resourceId: "r_2b3c4d5e",
      title: "Cancelled workshop",
      start: { kind: "date-time", value: "2024-06-02T09:00:00Z" },
      end: { kind: "date-time", value: "2024-06-02T11:00:00Z" },
      timeSemantics: "utc",
      evidenceId: "ev_10000003",
      detector: { name: "json-ld", version: "0.1.0" },
      status: "cancelled",
      warnings: [],
    },
    {
      id: "e_10000004",
      resourceId: "r_2b3c4d5e",
      title: "Date to be announced",
      timeSemantics: "unknown",
      evidenceId: "ev_10000004",
      detector: { name: "json-ld", version: "0.1.0" },
      status: "incomplete",
      warnings: ["startDate is missing"],
    },
    {
      id: "e_10000005",
      resourceId: "r_2b3c4d5e",
      title: "All hands",
      start: { kind: "date", value: "2024-06-10" },
      timeSemantics: "date",
      evidenceId: "ev_10000005",
      detector: { name: "json-ld", version: "0.1.0" },
      status: "confirmed",
      warnings: [],
    },
    {
      id: "e_10000006",
      resourceId: "r_2b3c4d5e",
      title: "Local meetup",
      start: { kind: "date-time", value: "2024-06-12T18:00:00" },
      timeSemantics: "floating",
      evidenceId: "ev_10000006",
      detector: { name: "microformats", version: "0.1.0" },
      status: "confirmed",
      warnings: [],
    },
  ],
  evidence: [
    {
      id: "ev_10000001",
      resourceId: "r_1a2b3c4d",
      candidateId: "e_10000001",
      sourceKind: "link",
      pageUrl: "https://example.com/events",
      selector: "a[href$='.ics']",
    },
    {
      id: "ev_10000002",
      resourceId: "r_2b3c4d5e",
      candidateId: "e_10000002",
      sourceKind: "json-ld",
      pageUrl: "https://example.com/conference",
      jsonPath: "$.@graph[0]",
    },
    {
      id: "ev_10000003",
      resourceId: "r_2b3c4d5e",
      candidateId: "e_10000003",
      sourceKind: "json-ld",
      pageUrl: "https://example.com/conference",
      jsonPath: "$.@graph[1]",
    },
    {
      id: "ev_10000004",
      resourceId: "r_2b3c4d5e",
      candidateId: "e_10000004",
      sourceKind: "json-ld",
      pageUrl: "https://example.com/conference",
      jsonPath: "$.@graph[2]",
    },
    {
      id: "ev_10000005",
      resourceId: "r_2b3c4d5e",
      candidateId: "e_10000005",
      sourceKind: "json-ld",
      pageUrl: "https://example.com/conference",
      jsonPath: "$.@graph[3]",
    },
    {
      id: "ev_10000006",
      resourceId: "r_2b3c4d5e",
      candidateId: "e_10000006",
      sourceKind: "microformats",
      pageUrl: "https://example.com/conference",
      selector: ".h-event",
    },
  ],
  coverage: [
    { id: "c_11111111", resourceId: "r_1a2b3c4d", scope: "complete", basis: "Whole ICS file downloaded and parsed." },
    { id: "c_22222222", resourceId: "r_2b3c4d5e", scope: "complete", basis: "All JSON-LD script blocks on the scanned page were inspected." },
    { id: "c_33333333", resourceId: "r_3c4d5e6f", scope: "unknown", basis: "Link-only resource; content was not fetched." },
  ],
  originals: [
    {
      id: "o_10000001",
      resourceId: "r_1a2b3c4d",
      contentType: "text/calendar",
      sha256: basicSha,
      encoding: "base64",
      data: basicB64,
      size: basicBytes.byteLength,
    },
  ],
  warnings: [
    { code: "RESOURCE_NOT_READ", message: "One subscription resource was saved as a link only." },
  ],
};

mkdirSync(join(fixtures, "bundles"), { recursive: true });
writeFileSync(join(fixtures, "bundles", "valid-bundle.json"), JSON.stringify(bundle, null, 2), "utf8");

const unsupported = { ...bundle, schema: "purqiek-discovery/2" };
writeFileSync(join(fixtures, "bundles", "unsupported-schema.json"), JSON.stringify(unsupported, null, 2), "utf8");

const corrupt = structuredClone(bundle);
corrupt.originals[0].sha256 = "0".repeat(64);
writeFileSync(join(fixtures, "bundles", "corrupt-bundle.json"), JSON.stringify(corrupt, null, 2), "utf8");

console.log("fixtures written: unicode-folded.ics, jcal/basic.json, bundles/*.json");
