import type { ExpandedInstance, ExpansionResult, SemanticEvent } from "./model.js";
import { addDays, addSeconds, formatTime, parseDuration, parseTime, wallKey, weekday, type CalendarTime } from "./time.js";

const WEEKDAY_INDEX: Record<string, number> = { MO: 0, TU: 1, WE: 2, TH: 3, FR: 4, SA: 5, SU: 6 };
const INDEX_WEEKDAY = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

export interface ExpansionOptions {
  maxInstances?: number;
  horizonYears?: number;
}

interface ParsedRrule {
  freq: string;
  interval: number;
  count?: number;
  until?: string;
  byday?: string[];
  wkst: string;
  unsupported: string[];
}

export function parseRruleParts(value: string): ParsedRrule | null {
  const parts = new Map<string, string>();
  for (const segment of value.split(";")) {
    if (!segment) continue;
    const eq = segment.indexOf("=");
    if (eq <= 0) return null;
    const key = segment.slice(0, eq).trim().toUpperCase();
    const partValue = segment.slice(eq + 1).trim().toUpperCase();
    if (parts.has(key)) return null;
    parts.set(key, partValue);
  }
  const freq = parts.get("FREQ");
  if (!freq) return null;
  const supported = new Set(["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "WKST"]);
  const unsupported = [...parts.keys()].filter((key) => !supported.has(key));
  const interval = Number(parts.get("INTERVAL") ?? "1");
  if (!Number.isInteger(interval) || interval < 1) return null;
  const countValue = parts.get("COUNT");
  const count = countValue === undefined ? undefined : Number(countValue);
  if (count !== undefined && (!Number.isInteger(count) || count < 1)) return null;
  const bydayValue = parts.get("BYDAY");
  const byday = bydayValue ? bydayValue.split(",") : undefined;
  if (byday && byday.some((day) => !/^(MO|TU|WE|TH|FR|SA|SU)$/.test(day))) {
    return { freq, interval, count, until: parts.get("UNTIL"), byday, wkst: parts.get("WKST") ?? "MO", unsupported: [...unsupported, "BYDAY-ORDINAL"] };
  }
  const wkst = parts.get("WKST") ?? "MO";
  if (!(wkst in WEEKDAY_INDEX)) return null;
  return { freq, interval, count, until: parts.get("UNTIL"), byday, wkst, unsupported };
}

function untilComparisonTime(until: string): { time?: CalendarTime; kind?: string; error?: string } {
  const parsed = parseTime(until);
  if (!parsed.ok || !parsed.time) return { error: parsed.error };
  return { time: parsed.time, kind: parsed.time.kind };
}

function untilIsUnsafe(start: CalendarTime, until: CalendarTime): string | null {
  if (start.kind === "date" && until.kind !== "date") return "UNTIL must be a DATE when DTSTART is a DATE.";
  if (start.kind !== "date" && until.kind === "date") return "UNTIL must be a DATE-TIME when DTSTART is a DATE-TIME.";
  if (until.kind === "zoned") {
    if (start.kind !== "zoned" || start.tzid !== until.tzid) {
      return "UNTIL mixes time zone semantics that Zakruor v0.1.0 cannot compare safely.";
    }
  }
  if (until.kind === "utc" && start.kind !== "utc") {
    return "UNTIL is UTC while DTSTART is not; comparing them requires full time zone rules that v0.1.0 does not implement.";
  }
  if (until.kind === "offset" || start.kind === "offset") {
    return "Numeric offset times cannot be compared safely in recurrence rules.";
  }
  return null;
}

function compareTime(a: CalendarTime, b: CalendarTime): number {
  const ka = wallKey(a);
  const kb = wallKey(b);
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}

function buildOverrides(event: SemanticEvent, allEvents: readonly SemanticEvent[]): Map<string, SemanticEvent[]> {
  const map = new Map<string, SemanticEvent[]>();
  if (!event.uid || event.recurrenceId) return map;
  for (const candidate of allEvents) {
    if (candidate.uid !== event.uid || !candidate.recurrenceId) continue;
    const key = wallKey(candidate.recurrenceId);
    const list = map.get(key) ?? [];
    list.push(candidate);
    map.set(key, list);
  }
  return map;
}

function instanceEnd(event: SemanticEvent, start: CalendarTime): CalendarTime | undefined {
  if (event.durationSeconds !== undefined) return addSeconds(start, event.durationSeconds);
  return undefined;
}

export function expandRecurrence(event: SemanticEvent, allEvents: readonly SemanticEvent[], options: ExpansionOptions = {}): ExpansionResult {
  const maxInstances = options.maxInstances ?? 1000;
  const horizonYears = options.horizonYears ?? 10;
  const start = event.start;
  if (!start) {
    return { expandable: false, reason: "Event has no usable DTSTART.", instances: [], truncated: false, total: 0 };
  }
  const overrides = buildOverrides(event, allEvents);
  const notRecurring = !event.rrule && event.rdates.length === 0 && overrides.size === 0;
  if (notRecurring) {
    const cancelled = event.status === "CANCELLED";
    const instance: ExpandedInstance = {
      recurrenceId: start.raw || formatTime(start),
      start,
      end: event.end ?? instanceEnd(event, start),
      status: event.status,
      source: "series",
      cancelled,
    };
    return { expandable: true, instances: [instance], truncated: false, total: 1 };
  }

  if (start.kind === "offset" || start.kind === "unknown") {
    return { expandable: false, reason: "DTSTART uses a time form that Zakruor does not expand.", instances: [], truncated: false, total: 0 };
  }

  const instances: ExpandedInstance[] = [];
  let generated = 0;
  let truncated = false;
  let seriesUntil: CalendarTime | undefined;
  let seriesCount: number | undefined;
  let rule: ParsedRrule | undefined;

  if (event.rrule) {
    const parsed = parseRruleParts(event.rrule);
    if (!parsed) {
      return { expandable: false, reason: "RRULE could not be parsed safely.", instances: [], truncated: false, total: 0 };
    }
    if (parsed.unsupported.length > 0) {
      return {
        expandable: false,
        reason: `RRULE uses parts that v0.1.0 does not expand: ${parsed.unsupported.join(", ")}.`,
        instances: [],
        truncated: false,
        total: 0,
      };
    }
    if (parsed.freq !== "DAILY" && parsed.freq !== "WEEKLY") {
      return { expandable: false, reason: `FREQ=${parsed.freq} is preserved but not expanded in v0.1.0.`, instances: [], truncated: false, total: 0 };
    }
    if (parsed.until !== undefined) {
      const until = untilComparisonTime(parsed.until);
      if (!until.time) {
        return { expandable: false, reason: until.error ?? "UNTIL could not be parsed.", instances: [], truncated: false, total: 0 };
      }
      const unsafe = untilIsUnsafe(start, until.time);
      if (unsafe) return { expandable: false, reason: unsafe, instances: [], truncated: false, total: 0 };
      seriesUntil = until.time;
    }
    if (parsed.count !== undefined && parsed.until !== undefined) {
      return { expandable: false, reason: "RRULE contains both COUNT and UNTIL.", instances: [], truncated: false, total: 0 };
    }
    seriesCount = parsed.count;
    rule = parsed;
  }

  const horizon = new Date(Date.UTC(start.year + horizonYears, start.month - 1, start.day, start.hour, start.minute, start.second));
  const matchesUntil = (time: CalendarTime): boolean => {
    if (!seriesUntil) return true;
    return compareTime(time, seriesUntil) <= 0;
  };

  const candidates: { start: CalendarTime; source: "series" | "rdate" }[] = [];
  const pushSeries = (time: CalendarTime): boolean => {
    if (seriesCount !== undefined && generated >= seriesCount) return false;
    if (seriesUntil && !matchesUntil(time)) return false;
    const instant = Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second);
    if (instant > horizon.getTime()) {
      truncated = true;
      return false;
    }
    generated += 1;
    candidates.push({ start: time, source: "series" });
    if (candidates.length >= maxInstances) {
      truncated = true;
      return false;
    }
    return true;
  };

  if (rule) {
    if (rule.freq === "DAILY") {
      for (let n = 0; ; n += 1) {
        if (seriesCount !== undefined && generated >= seriesCount) break;
        const time = addDays(start, n * rule.interval);
        if (seriesUntil && compareTime(time, seriesUntil) > 0) break;
        const include = !rule.byday || rule.byday.includes(INDEX_WEEKDAY[(weekday(time) + 6) % 7]!);
        if (include) {
          if (!pushSeries(time)) break;
        }
        if (n > maxInstances * 400 + 1000) {
          truncated = true;
          break;
        }
      }
    } else {
      const anchorWeekStart = addDays(start, -((weekday(start) + 6) % 7 === 0 ? 6 : 0));
      void anchorWeekStart;
      const startWeekIndex = (() => {
        const js = weekday(start);
        const moIndex = (js + 6) % 7;
        const wkstIndex = WEEKDAY_INDEX[rule.wkst]!;
        return (moIndex - wkstIndex + 7) % 7;
      })();
      const startWeekStart = addDays(start, -startWeekIndex);
      const daysOfWeek = rule.byday ? rule.byday.map((day) => WEEKDAY_INDEX[day]!) : [WEEKDAY_INDEX[INDEX_WEEKDAY[(weekday(start) + 6) % 7]!]!];
      const wkstIndex = WEEKDAY_INDEX[rule.wkst]!;
      for (let week = 0; ; week += 1) {
        if (seriesCount !== undefined && generated >= seriesCount) break;
        if (week % rule.interval !== 0) {
          if (week > maxInstances * 400 + 1000) {
            truncated = true;
            break;
          }
          continue;
        }
        for (const day of daysOfWeek) {
          const offset = (day - wkstIndex + 7) % 7;
          const time = addDays(startWeekStart, week * 7 + offset);
          if (compareTime(time, start) < 0) continue;
          if (seriesUntil && compareTime(time, seriesUntil) > 0) continue;
          if (!pushSeries(time)) break;
        }
        if (seriesUntil && compareTime(addDays(startWeekStart, week * 7), seriesUntil) > 0) break;
        if (week > maxInstances * 400 + 1000) {
          truncated = true;
          break;
        }
        if (seriesCount !== undefined && generated >= seriesCount) break;
        if (candidates.length >= maxInstances) break;
      }
    }
  } else if (event.rdates.length > 0) {
    // RDATE-only series: the base instance is still part of the series.
    pushSeries(start);
  }

  for (const rdate of event.rdates) {
    candidates.push({ start: rdate, source: "rdate" });
  }

  const excludedKeys = new Set(event.exdates.map((time) => `${wallKey(time)}|${time.kind === "date" ? "date" : "dt"}`));
  const seen = new Set<string>();
  const sortedCandidates = candidates
    .filter((candidate) => candidate.source === "series" || !excludedKeys.has(`${wallKey(candidate.start)}|${candidate.start.kind === "date" ? "date" : "dt"}`))
    .sort((a, b) => compareTime(a.start, b.start));
  let total = 0;
  for (const candidate of sortedCandidates) {
    const key = `${wallKey(candidate.start)}|${candidate.start.kind === "date" ? "date" : "dt"}`;
    if (candidate.source === "series" && excludedKeys.has(key)) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    total += 1;
    const overrideList = overrides.get(key);
    if (overrideList && overrideList.length > 0) {
      const override = overrideList[0]!;
      for (const extra of overrideList.slice(1)) {
        void extra;
      }
      const overrideStart = override.start ?? candidate.start;
      const cancelled = override.status === "CANCELLED";
      instances.push({
        recurrenceId: override.recurrenceId?.raw ?? candidate.start.raw,
        start: overrideStart,
        end: override.end ?? instanceEnd(override, overrideStart),
        status: override.status,
        source: "override",
        cancelled,
        overridePath: override.path,
      });
      continue;
    }
    instances.push({
      recurrenceId: candidate.start.raw || formatTime(candidate.start),
      start: candidate.start,
      end: instanceEnd(event, candidate.start),
      status: event.status,
      source: candidate.source,
      cancelled: event.status === "CANCELLED",
    });
  }

  const knownKeys = new Set(instances.map((instance) => `${wallKey(instance.start)}|${instance.start.kind === "date" ? "date" : "dt"}`));
  for (const [key, overrideList] of overrides) {
    if (knownKeys.has(key)) continue;
    for (const override of overrideList) {
      const overrideStart = override.start;
      if (!overrideStart) continue;
      instances.push({
        recurrenceId: override.recurrenceId?.raw ?? formatTime(overrideStart),
        start: overrideStart,
        end: override.end ?? instanceEnd(override, overrideStart),
        status: override.status,
        source: "override",
        cancelled: override.status === "CANCELLED",
        overridePath: override.path,
      });
    }
  }

  instances.sort((a, b) => compareTime(a.start, b.start));
  return { expandable: true, instances, truncated, total };
}

export function applyDuration(start: CalendarTime, durationValue: string): CalendarTime | undefined {
  const parsed = parseDuration(durationValue);
  if (!parsed.ok || parsed.seconds === undefined) return undefined;
  return addSeconds(start, parsed.seconds);
}
