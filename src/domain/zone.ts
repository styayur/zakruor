import { getProperties, getProperty, type RawComponent } from "../document/raw.js";
import { parseRruleParts, WEEKDAYS } from "./rrule.js";
import { addSeconds, civilSeconds, daysInMonth, inCalendarRange, parseTime, parseUtcOffset, weekday, type CalendarTime } from "./time.js";

interface Transition {
  wall: number;
  from: number;
  to: number;
}

interface Resolution {
  offset: number;
  gap: boolean;
  fold: boolean;
}

export interface ZoneRules {
  resolve(time: CalendarTime): Resolution | undefined;
  advance(time: CalendarTime, seconds: number): CalendarTime | undefined;
}

// Compare only within a known time domain. A gap and a later wall time can denote one occurrence.
export function comparisonSeconds(time: CalendarTime, zone?: ZoneRules): number | undefined {
  if (time.second === 60 || time.kind === "unknown" || time.kind === "offset") return undefined;
  if (time.kind !== "zoned") return civilSeconds(time);
  const resolution = zone?.resolve(time);
  if (!resolution) return undefined;
  return civilSeconds(time) - resolution.offset;
}

type Annual = (year: number) => Transition | undefined;

function annualRule(start: CalendarTime, value: string, from: number, to: number): Annual | undefined {
  const rule = parseRruleParts(value);
  if (!rule || rule.freq !== "YEARLY" || rule.count || rule.interval !== 1 || rule.unsupported.length ||
      rule.bysetpos || rule.byyearday || rule.byweekno ||
      rule.bymonth?.length !== 1 || rule.bymonthday && rule.byday || (rule.bymonthday?.length ?? 0) > 1 ||
      (rule.byday && (rule.byday.length !== 1 || !/^[+-]?[1-5][A-Z]{2}$/.test(rule.byday[0]!)))) return undefined;
  const until = rule.until && parseTime(rule.until).time;
  if (until && (until.kind !== "utc" || until.second === 60)) return undefined;
  const month = rule.bymonth[0]!;
  const monthday = rule.bymonthday?.[0] ?? start.day;
  // Years without an onset require a wider search for the preceding offset.
  if (!rule.byday && Math.abs(monthday) > daysInMonth(2001, month)) return undefined;
  return (year) => {
    if (year < start.year || year > 9999) return undefined;
    const last = daysInMonth(year, month);
    let day = monthday > 0 ? monthday : last + 1 + monthday;
    if (rule.byday) {
      const pattern = rule.byday[0]!;
      const ordinal = Number(pattern.slice(0, -2));
      const direction = Math.sign(ordinal);
      const anchor = direction > 0 ? 1 : last;
      const diff = WEEKDAYS.indexOf(pattern.slice(-2)) - weekday({ ...start, year, month, day: anchor });
      day = anchor + direction * ((diff * direction + 7) % 7 + 7 * (Math.abs(ordinal) - 1));
    }
    if (day < 1 || day > last) return undefined;
    const wall = civilSeconds({ ...start, year, month, day });
    if (wall < civilSeconds(start) || until && wall - from > civilSeconds(until)) return undefined;
    return { wall, from, to };
  };
}

// Only the supplied VTIMEZONE defines offsets. A matching IANA name never authorizes a system-zone fallback.
export function compileZone(component: RawComponent): ZoneRules | undefined {
  const fixed: Transition[] = [];
  const yearly: Annual[] = [];
  for (const entry of component.components) {
    if (!["STANDARD", "DAYLIGHT"].includes(entry.name)) return undefined;
    const start = parseTime(getProperty(entry, "DTSTART")?.value ?? "").time;
    const from = parseUtcOffset(getProperty(entry, "TZOFFSETFROM")?.value ?? "");
    const to = parseUtcOffset(getProperty(entry, "TZOFFSETTO")?.value ?? "");
    if (start?.kind !== "floating" || start.second === 60 || from === undefined || to === undefined) return undefined;
    fixed.push({ wall: civilSeconds(start), from, to });
    for (const property of getProperties(entry, "RDATE")) {
      for (const value of property.value.split(",")) {
        const time = parseTime(value).time;
        if (time?.kind !== "floating" || time.second === 60 || fixed.length >= 256) return undefined;
        fixed.push({ wall: civilSeconds(time), from, to });
      }
    }
    const rrule = getProperty(entry, "RRULE");
    if (rrule) {
      const annual = annualRule(start, rrule.value, from, to);
      if (!annual || yearly.length >= 32) return undefined;
      yearly.push(annual);
      const until = parseRruleParts(rrule.value)?.until;
      if (until) {
        const end = parseTime(until).time!;
        const final = annual(addSeconds(end, from).year);
        if (!final || final.wall - from !== civilSeconds(end)) return undefined;
        fixed.push(final);
      }
    }
    if (fixed.length > 256) return undefined;
  }
  if (!fixed.length) return undefined;
  const cache = new Map<number, Transition[]>();
  function timeline(year: number): Transition[] {
    const cached = cache.get(year);
    if (cached) return cached;
    const points = fixed.slice();
    for (const annual of yearly) {
      for (let y = year - 2; y <= year + 1; y++) {
        const point = annual(y);
        if (point) points.push(point);
      }
    }
    points.sort((a, b) => a.wall - a.from - (b.wall - b.from));
    const result: Transition[] = [];
    for (const point of points) {
      const previous = result.at(-1);
      if (previous) {
        if (point.wall === previous.wall && point.from === previous.from && point.to === previous.to) continue;
        if (point.wall - point.from <= previous.wall - previous.from ||
            point.wall <= previous.wall || point.wall - previous.wall < 172800 ||
            (point.from !== previous.to && (yearly.length === 0 || point.wall - previous.wall < 366 * 86400))) return [];
      }
      result.push(point);
    }
    if (cache.size < 32) cache.set(year, result);
    return result;
  }

  function resolve(time: CalendarTime): Resolution | undefined {
    const points = timeline(time.year);
    const wall = civilSeconds(time);
    if (time.second === 60 || !points.length || wall < points[0]!.wall) return undefined;
    let offset = points[0]!.from;
    for (const transition of points) {
      const { from, to } = transition;
      const after = transition.wall + to - from;
      if (wall < Math.min(after, transition.wall)) break;
      if (wall < Math.max(after, transition.wall)) return { offset: from, gap: to > from, fold: to < from };
      offset = to;
    }
    return { offset, gap: false, fold: false };
  }

  function advance(time: CalendarTime, seconds: number): CalendarTime | undefined {
    const start = resolve(time);
    if (!start) return undefined;
    if (!seconds && !start.gap) return time;
    const target = civilSeconds(time) - start.offset + seconds;
    const year = new Date(target * 1000).getUTCFullYear();
    if (!Number.isFinite(year)) return undefined;
    const points = timeline(year);
    let offset: number | undefined;
    for (const point of points) {
      if (point.wall - point.from > target) break;
      offset = point.to;
    }
    if (offset === undefined) return undefined;
    const result = addSeconds(time, seconds + offset - start.offset);
    // A wall time in the second pass through a fold cannot encode this result unambiguously.
    if (!inCalendarRange(result) || resolve(result)?.offset !== offset) return undefined;
    return result;
  }

  return { resolve, advance };
}
