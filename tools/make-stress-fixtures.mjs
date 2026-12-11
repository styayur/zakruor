#!/usr/bin/env node
/**
 * Regenerates the stress fixtures deterministically:
 *   huge-attendee.ics  — valid calendar with 2,000 attendees (~220 KiB)
 *   malicious.ics      — one content line far above the declared line limit
 *   deep-nesting.ics   — component nesting above the declared depth limit
 */
import { writeFileSync } from "node:fs";

const CRLF = "\r\n";
const lines = (...values) => `${values.join(CRLF)}${CRLF}`;

const attendees = Array.from({ length: 2000 }, (_, index) => {
  const n = String(index + 1).padStart(4, "0");
  return `ATTENDEE;CN=Person ${n};ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=TRUE:mailto:person${n}@example.com`;
});

writeFileSync(
  "fixtures/ics/huge-attendee.ics",
  lines(
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Example Corp//Calendar 1.0//EN",
    "BEGIN:VEVENT",
    "UID:big-1@example.com",
    "DTSTAMP:20240102T101500Z",
    "DTSTART:20240401T100000Z",
    "DTEND:20240401T110000Z",
    "SUMMARY:Many attendees",
    "DESCRIPTION:Stress fixture with two thousand attendees.",
    ...attendees,
    "END:VEVENT",
    "END:VCALENDAR",
  ),
  "utf8",
);

const longLine = `DESCRIPTION:${"A".repeat(300_000)}`;
writeFileSync(
  "fixtures/ics/malicious.ics",
  lines(
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Example Corp//Calendar 1.0//EN",
    "BEGIN:VEVENT",
    "UID:malicious-1@example.com",
    "DTSTAMP:20240102T101500Z",
    "DTSTART:20240401T100000Z",
    "SUMMARY:Oversized line",
    longLine,
    "END:VEVENT",
    "END:VCALENDAR",
  ),
  "utf8",
);

const depth = 20;
const nested = Array.from({ length: depth }, (_, index) => `BEGIN:X-LEVEL-${index + 1}`).map((value) => value);
const closing = Array.from({ length: depth }, (_, index) => `END:X-LEVEL-${depth - index}`);
writeFileSync(
  "fixtures/ics/deep-nesting.ics",
  lines(
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Example Corp//Calendar 1.0//EN",
    ...nested,
    "BEGIN:VEVENT",
    "UID:deep-1@example.com",
    "DTSTAMP:20240102T101500Z",
    "DTSTART:20240401T100000Z",
    "SUMMARY:Deeply nested",
    "END:VEVENT",
    ...closing,
    "END:VCALENDAR",
  ),
  "utf8",
);

console.log("stress fixtures written");
