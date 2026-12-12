import { daysInMonth, parseTime, weekday, type CalendarTime } from "./time.js";

export const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

export interface ParsedRrule {
  freq: string;
  interval: number;
  count?: number;
  until?: string;
  byday?: string[];
  bymonth?: number[];
  bymonthday?: number[];
  wkst: string;
  unsupported: string[];
}

const numericBounds = new Map([
  ["BYSECOND", [0, 60]], ["BYMINUTE", [0, 59]], ["BYHOUR", [0, 23]],
  ["BYMONTHDAY", [-31, 31]], ["BYYEARDAY", [-366, 366]],
  ["BYWEEKNO", [-53, 53]], ["BYMONTH", [1, 12]], ["BYSETPOS", [-366, 366]],
] as const);

function validNumber(value: string, min: number, max: number): boolean {
  const signed = min < 0;
  if (!(signed ? /^[+-]?\d+$/ : /^\d+$/).test(value)) return false;
  const number = Number(value);
  return (max >= 1000 || value.replace(/^[+-]/, "").length <= String(max).length) &&
    number >= min && number <= max && (!signed || number !== 0) && Number.isSafeInteger(number);
}

export function parseRruleParts(value: string): ParsedRrule | null {
  const parts = new Map<string, string>();
  for (const segment of value.toUpperCase().split(";")) {
    const match = /^([A-Z0-9-]+)=([^=;\s]+)$/.exec(segment);
    if (!match || parts.has(match[1]!)) return null;
    parts.set(match[1]!, match[2]!);
  }
  const freq = parts.get("FREQ");
  if (!freq || !/^(SECONDLY|MINUTELY|HOURLY|DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(freq)) return null;
  const until = parts.get("UNTIL");
  const count = parts.get("COUNT");
  if (count && (until || !validNumber(count, 1, Number.MAX_SAFE_INTEGER))) return null;
  if (until) {
    const time = parseTime(until).time;
    if (!time || time.kind === "offset") return null;
  }
  const interval = parts.get("INTERVAL") ?? "1";
  if (!validNumber(interval, 1, Number.MAX_SAFE_INTEGER)) return null;
  const wkst = parts.get("WKST") ?? "MO";
  if (!WEEKDAYS.includes(wkst)) return null;
  const byday = parts.get("BYDAY")?.split(",");
  for (const day of byday ?? []) {
    if (!WEEKDAYS.includes(day.slice(-2))) return null;
    if (day.length > 2 && (!validNumber(day.slice(0, -2), -53, 53) ||
        !["MONTHLY", "YEARLY"].includes(freq) || parts.has("BYWEEKNO"))) return null;
  }
  for (const [field, [min, max]] of numericBounds) {
    const values = parts.get(field);
    if (values && values.split(",").some((item) => !validNumber(item, min, max))) return null;
  }
  if (freq === "WEEKLY" && parts.has("BYMONTHDAY")) return null;
  if (freq !== "YEARLY" && parts.has("BYWEEKNO")) return null;
  if (["DAILY", "WEEKLY", "MONTHLY"].includes(freq) && parts.has("BYYEARDAY")) return null;
  if (parts.has("BYSETPOS") && ![...parts.keys()].some((key) => key !== "BYSETPOS" && key.startsWith("BY"))) return null;
  const supported = ["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "WKST", "BYMONTH", "BYMONTHDAY"];
  const unsupported = [...parts.keys()].filter((key) => !supported.includes(key));
  return {
    freq, interval: Number(interval), count: count ? Number(count) : undefined,
    until, byday: byday && [...new Set(byday)], wkst, unsupported,
    bymonth: parts.has("BYMONTH") ? [...new Set(parts.get("BYMONTH")!.split(",").map(Number))] : undefined,
    bymonthday: parts.has("BYMONTHDAY") ? [...new Set(parts.get("BYMONTHDAY")!.split(",").map(Number))] : undefined,
  };
}

export function matchesDay(time: CalendarTime, rule: ParsedRrule): boolean {
  if (rule.bymonth && !rule.bymonth.includes(time.month)) return false;
  if (rule.bymonthday && !rule.bymonthday.includes(time.day) &&
      !rule.bymonthday.includes(time.day - daysInMonth(time.year, time.month) - 1)) return false;
  return !rule.byday || rule.byday.includes(WEEKDAYS[weekday(time)]!);
}

export function recurrenceIssue(start: CalendarTime, rule: ParsedRrule): string | undefined {
  if (rule.until && parseTime(rule.until).time?.kind !== (start.kind === "zoned" ? "utc" : start.kind)) {
    return "UNTIL must match DTSTART semantics, with UTC required for a TZID start.";
  }
  if (start.kind === "date" && rule.unsupported.some((key) => ["BYHOUR", "BYMINUTE", "BYSECOND"].includes(key))) {
    return "DATE recurrences cannot include time-of-day rules.";
  }
  if (["DAILY", "WEEKLY"].includes(rule.freq) && !rule.unsupported.length && !matchesDay(start, rule)) {
    return "DTSTART is not synchronized with RRULE, so its recurrence set is undefined.";
  }
  return undefined;
}
