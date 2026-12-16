import { addDays, dayNumber, daysInMonth, daysInYear, fromDayNumber, inCalendarRange, parseTime, yearDay, type CalendarTime } from "./time.js";

export const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

export const EXPANDABLE_FREQUENCIES = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"];

export interface ParsedRrule {
  freq: string;
  interval: number;
  count?: number;
  until?: string;
  byday?: string[];
  bymonth?: number[];
  bymonthday?: number[];
  byyearday?: number[];
  byweekno?: number[];
  bysetpos?: number[];
  wkst: string;
  unsupported: string[];
}

interface Day {
  year: number;
  month: number;
  day: number;
}

const numericBounds = new Map([
  ["BYSECOND", [0, 60]], ["BYMINUTE", [0, 59]], ["BYHOUR", [0, 23]],
  ["BYMONTHDAY", [-31, 31]], ["BYYEARDAY", [-366, 366]],
  ["BYWEEKNO", [-53, 53]], ["BYMONTH", [1, 12]], ["BYSETPOS", [-366, 366]],
] as const);

const SUPPORTED = ["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "WKST", "BYMONTH", "BYMONTHDAY", "BYYEARDAY", "BYWEEKNO", "BYSETPOS"];

function validNumber(value: string, min: number, max: number): boolean {
  const signed = min < 0;
  if (!(signed ? /^[+-]?\d+$/ : /^\d+$/).test(value)) return false;
  const number = Number(value);
  return (max >= 1000 || value.replace(/^[+-]/, "").length <= String(max).length) &&
    number >= min && number <= max && (!signed || number !== 0) && Number.isSafeInteger(number);
}

function numberList(value: string | undefined): number[] | undefined {
  return value === undefined ? undefined : [...new Set(value.split(",").map(Number))].sort((a, b) => a - b);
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
  const unsupported = [...parts.keys()].filter((key) => !SUPPORTED.includes(key));
  return {
    freq, interval: Number(interval), count: count ? Number(count) : undefined,
    until, byday: byday && [...new Set(byday)], wkst, unsupported,
    bymonth: numberList(parts.get("BYMONTH")),
    bymonthday: numberList(parts.get("BYMONTHDAY")),
    byyearday: numberList(parts.get("BYYEARDAY")),
    byweekno: numberList(parts.get("BYWEEKNO")),
    bysetpos: numberList(parts.get("BYSETPOS")),
  };
}

// 1970-01-01 was a Thursday, so day number 0 maps to WEEKDAYS index 4.
function weekdayOf(day: number): number {
  return (((day + 4) % 7) + 7) % 7;
}

// Week 1 of a year is the first week with at least four days in that year, counted against WKST.
function firstWeekStart(year: number, wkst: number): number {
  const january = dayNumber({ year, month: 1, day: 1 });
  const offset = (weekdayOf(january) - wkst + 7) % 7;
  return offset <= 3 ? january - offset : january + (7 - offset);
}

function weeksInYear(year: number, wkst: number): number {
  return (firstWeekStart(year + 1, wkst) - firstWeekStart(year, wkst)) / 7;
}

// A calendar day belongs to exactly one week-year, so no day is counted by two intervals.
function weekOf(day: Day, wkst: number): { week: number; weeks: number } {
  const number = dayNumber(day);
  const own = firstWeekStart(day.year, wkst);
  if (number < own) {
    const previous = weeksInYear(day.year - 1, wkst);
    return { week: previous - Math.floor((own - number - 1) / 7), weeks: previous };
  }
  const next = firstWeekStart(day.year + 1, wkst);
  if (number >= next) return { week: 1 + Math.floor((number - next) / 7), weeks: weeksInYear(day.year + 1, wkst) };
  return { week: 1 + Math.floor((number - own) / 7), weeks: weeksInYear(day.year, wkst) };
}

function matches(ordinal: number, position: number, length: number): boolean {
  return ordinal > 0 ? position === ordinal : position === length + 1 + ordinal;
}

function nthWeekday(number: number, from: number, to: number, current: number, ordinal: number): boolean {
  if (ordinal > 0) return from + ((current - weekdayOf(from) + 7) % 7) + (ordinal - 1) * 7 === number;
  return to - ((weekdayOf(to) - current + 7) % 7) + (ordinal + 1) * 7 === number;
}

// An ordinal BYDAY counts within the month when BYMONTH is present on a YEARLY rule, and within the year otherwise.
function ordinalScope(day: Day, rule: ParsedRrule, bymonth: number[] | undefined): [number, number] {
  if (rule.freq === "YEARLY" && !bymonth) {
    return [dayNumber({ year: day.year, month: 1, day: 1 }), dayNumber({ year: day.year, month: 12, day: 31 })];
  }
  return [
    dayNumber({ year: day.year, month: day.month, day: 1 }),
    dayNumber({ year: day.year, month: day.month, day: daysInMonth(day.year, day.month) }),
  ];
}

function matchesByDay(day: Day, rule: ParsedRrule, byday: string[], bymonth: number[] | undefined): boolean {
  const number = dayNumber(day);
  const current = weekdayOf(number);
  return byday.some((entry) => {
    if (WEEKDAYS[current] !== entry.slice(-2)) return false;
    if (entry.length === 2) return true;
    const [from, to] = ordinalScope(day, rule, bymonth);
    return nthWeekday(number, from, to, current, Number(entry.slice(0, -2)));
  });
}

function selectPositions(days: Day[], positions: number[]): Day[] {
  const picked = new Set<number>();
  for (const position of positions) {
    const index = position > 0 ? position - 1 : days.length + position;
    if (index >= 0 && index < days.length) picked.add(index);
  }
  return days.filter((_, index) => picked.has(index));
}

function monthDays(year: number, month: number): Day[] {
  return Array.from({ length: daysInMonth(year, month) }, (_, index) => ({ year, month, day: index + 1 }));
}

function yearDays(year: number): Day[] {
  return Array.from({ length: 12 }, (_, index) => monthDays(year, index + 1)).flat();
}

function weekDays(start: CalendarTime, rule: ParsedRrule, index: number): Day[] {
  const wkst = WEEKDAYS.indexOf(rule.wkst);
  const offset = (weekdayOf(dayNumber(start)) - wkst + 7) % 7;
  const first = dayNumber(start) - offset + index * rule.interval * 7;
  return Array.from({ length: 7 }, (_, offset2) => fromDayNumber(first + offset2))
    .filter((day) => day.year >= 1 && day.year <= 9999);
}

function periodDays(start: CalendarTime, rule: ParsedRrule, index: number): Day[] {
  if (rule.freq === "DAILY") {
    const time = addDays(start, index * rule.interval);
    return inCalendarRange(time) ? [{ year: time.year, month: time.month, day: time.day }] : [];
  }
  if (rule.freq === "WEEKLY") return weekDays(start, rule, index);
  if (rule.freq === "MONTHLY") {
    const monthIndex = start.month - 1 + index * rule.interval;
    const year = start.year + Math.floor(monthIndex / 12);
    return year >= 1 && year <= 9999 ? monthDays(year, ((monthIndex % 12) + 12) % 12 + 1) : [];
  }
  const year = start.year + index * rule.interval;
  return year >= 1 && year <= 9999 ? yearDays(year) : [];
}

/**
 * The occurrences of one recurrence interval, in ascending order.
 *
 * Months and years are iterated as calendar periods. Every BY part filters the interval set, and BYSETPOS
 * selects positions from the already filtered and already sorted set. Invalid dates never enter the set.
 */
export function intervalDays(start: CalendarTime, rule: ParsedRrule, index: number): CalendarTime[] {
  const days = periodDays(start, rule, index);
  if (!days.length) return [];
  const selector = Boolean(rule.byweekno || rule.byyearday || rule.bymonthday || rule.byday);
  let bymonth = rule.bymonth;
  let bymonthday = rule.bymonthday;
  let byday = rule.byday;
  if (!selector) {
    if (rule.freq === "YEARLY") {
      bymonth ??= [start.month];
      bymonthday = [start.day];
    } else if (rule.freq === "MONTHLY") {
      bymonthday = [start.day];
    } else if (rule.freq === "WEEKLY") {
      byday = [WEEKDAYS[weekdayOf(dayNumber(start))]!];
    }
  }
  let kept = days;
  if (bymonth) kept = kept.filter((day) => bymonth.includes(day.month));
  if (rule.byweekno) {
    const wkst = WEEKDAYS.indexOf(rule.wkst);
    kept = kept.filter((day) => {
      const info = weekOf(day, wkst);
      return rule.byweekno!.some((ordinal) => matches(ordinal, info.week, info.weeks));
    });
  }
  if (rule.byyearday) {
    kept = kept.filter((day) => rule.byyearday!.some((ordinal) => matches(ordinal, yearDay(day), daysInYear(day.year))));
  }
  if (bymonthday) {
    kept = kept.filter((day) => bymonthday.some((ordinal) => matches(ordinal, day.day, daysInMonth(day.year, day.month))));
  }
  if (byday) kept = kept.filter((day) => matchesByDay(day, rule, byday, bymonth));
  if (rule.bysetpos) kept = selectPositions(kept, rule.bysetpos);
  return kept.map((day) => ({ ...start, raw: "", ...day }));
}

export function recurrenceIssue(start: CalendarTime, rule: ParsedRrule): string | undefined {
  if (rule.until && parseTime(rule.until).time?.kind !== (start.kind === "zoned" ? "utc" : start.kind)) {
    return "UNTIL must match DTSTART semantics, with UTC required for a TZID start.";
  }
  if (start.kind === "date" && rule.unsupported.some((key) => ["BYHOUR", "BYMINUTE", "BYSECOND"].includes(key))) {
    return "DATE recurrences cannot include time-of-day rules.";
  }
  if (!rule.unsupported.length && EXPANDABLE_FREQUENCIES.includes(rule.freq)) {
    const first = dayNumber(start);
    if (!intervalDays(start, rule, 0).some((time) => dayNumber(time) === first)) {
      return "DTSTART is not synchronized with RRULE, so its recurrence set is undefined.";
    }
  }
  return undefined;
}
