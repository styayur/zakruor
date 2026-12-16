import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

export const root = process.cwd();

export function fixture(...parts: string[]): string {
  return join(root, "fixtures", ...parts);
}

export function readFixture(...parts: string[]): string {
  return readFileSync(fixture(...parts), "utf8");
}

export function readFixtureBytes(...parts: string[]): Uint8Array {
  return new Uint8Array(readFileSync(fixture(...parts)));
}

export function sha256(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export const ICS_NAMES = [
  "basic.ics",
  "all-day.ics",
  "utc-floating.ics",
  "timezone-custom.ics",
  "dst-boundary.ics",
  "recurring.ics",
  "recurrences-overrides.ics",
  "rdate-exdate.ics",
  "recurrence-complex.ics",
  "range-thisandfuture.ics",
  "valarm.ics",
  "unknown.ics",
  "unicode-folded.ics",
  "damaged.ics",
];
