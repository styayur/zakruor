import { getProperty, paramValue } from "../document/raw.js";
import type { ExpandedInstance, ExpansionResult, SemanticEvent } from "./model.js";
import { EXPANDABLE_FREQUENCIES, intervalDays, parseRruleParts, recurrenceIssue, WEEKDAYS, type ParsedRrule } from "./rrule.js";
import { addDays, addSeconds, civilSeconds, dayNumber, formatTime, inCalendarRange, parseDuration, parseTime, weekday, type CalendarTime } from "./time.js";
import { comparisonSeconds, type ZoneRules } from "./zone.js";

export { parseRruleParts };
export const MAX_INSTANCES = 1000;

export interface ExpansionOptions {
  maxInstances?: number;
  horizonYears?: number;
  zone?: ZoneRules;
  budget?: { remaining: number };
}

function unavailable(reason: string): ExpansionResult {
  return { expandable: false, reason, instances: [], truncated: false, total: 0 };
}

export function sameDomain(a: CalendarTime, b: CalendarTime): boolean {
  return a.kind === b.kind && a.tzid === b.tzid && a.offsetMinutes === b.offsetMinutes;
}

function advance(time: CalendarTime, seconds: number, zone?: ZoneRules): CalendarTime | undefined {
  if (time.second === 60 || !Number.isSafeInteger(seconds)) return undefined;
  if (time.kind === "zoned") return zone?.advance(time, seconds);
  const end = addSeconds(time, seconds);
  return inCalendarRange(end) ? end : undefined;
}

export function applyDuration(start: CalendarTime, value: string, zone?: ZoneRules): CalendarTime | undefined {
  const duration = parseDuration(value);
  if (!duration.ok || start.kind === "date" && /T/i.test(value)) return undefined;
  const afterDays = addDays(start, duration.nominalDays);
  if (!inCalendarRange(afterDays)) return undefined;
  return advance(afterDays, duration.exactSeconds, zone);
}

function instanceEnd(event: SemanticEvent, start: CalendarTime, zone?: ZoneRules): CalendarTime | undefined {
  if (event.duration) return applyDuration(start, event.duration, zone);
  if (event.end && event.start) {
    if (!sameDomain(event.start, event.end) || event.end.second === 60) return undefined;
    const from = comparisonSeconds(event.start, zone), to = comparisonSeconds(event.end, zone);
    if (from === undefined || to === undefined) return undefined;
    const span = to - from;
    if (span <= 0) return undefined;
    return advance(start, span, zone);
  }
  return advance(start, event.durationSeconds ?? (start.kind === "date" ? 86400 : 0), zone);
}

function* candidateDays(start: CalendarTime, rule: ParsedRrule | undefined, maxYear: number): Generator<CalendarTime> {
  if (!rule) {
    yield start;
    return;
  }
  const first = dayNumber(start);
  const bound = dayNumber({ year: maxYear, month: 12, day: 31 });
  let previous = first - 1;
  for (let index = 0; ; index++) {
    for (const time of intervalDays(start, rule, index)) {
      const number = dayNumber(time);
      // Candidates before DTSTART never enter the set, and a repeated day is never counted twice.
      if (number < first || number <= previous) continue;
      previous = number;
      yield number === first ? start : time;
    }
    if (!intervalStart(start, rule, index + 1, bound)) return;
  }
}

function intervalStart(start: CalendarTime, rule: ParsedRrule, index: number, bound: number): boolean {
  let number: number;
  if (rule.freq === "YEARLY") {
    number = dayNumber({ year: start.year + index * rule.interval, month: 1, day: 1 });
  } else if (rule.freq === "MONTHLY") {
    const monthIndex = start.month - 1 + index * rule.interval;
    number = dayNumber({ year: start.year + Math.floor(monthIndex / 12), month: ((monthIndex % 12) + 12) % 12 + 1, day: 1 });
  } else {
    const offset = rule.freq === "WEEKLY" ? (weekday(start) - WEEKDAYS.indexOf(rule.wkst) + 7) % 7 : 0;
    number = dayNumber(start) - offset + index * rule.interval * (rule.freq === "WEEKLY" ? 7 : 1);
  }
  return Number.isFinite(number) && number <= bound;
}

export function expandRecurrence(event: SemanticEvent, allEvents: readonly SemanticEvent[], options: ExpansionOptions = {}): ExpansionResult {
  const start = event.start;
  if (!start || start.kind === "offset" || start.kind === "unknown" || start.second === 60) {
    return unavailable("DTSTART has no safely expandable time.");
  }
  const max = options.maxInstances ?? MAX_INSTANCES;
  const years = options.horizonYears ?? 10;
  if (!Number.isSafeInteger(max) || max < 0 || !Number.isSafeInteger(years) || years < 0) {
    return unavailable("Invalid recurrence limits.");
  }
  const limit = Math.min(max, MAX_INSTANCES);
  const horizon = civilSeconds({ ...start, year: start.year + Math.min(years, 10) });
  const rule = event.rrule ? parseRruleParts(event.rrule) : undefined;
  if (rule === null) return unavailable("Invalid RRULE.");
  if (rule) {
    const problem = recurrenceIssue(start, rule);
    if (problem) return unavailable(problem);
    if (rule.unsupported.length || !EXPANDABLE_FREQUENCIES.includes(rule.freq)) {
      return unavailable("Unsupported recurrence parts: " + [rule.freq, ...rule.unsupported].join(", ") + ".");
    }
  }
  const until = rule?.until ? parseTime(rule.until).time : undefined;
  if (until?.second === 60) return unavailable("UNTIL requires leap-second rules.");
  const zone = start.kind === "zoned" ? options.zone : undefined;
  if (start.kind === "zoned" && !zone?.resolve(start)) {
    return unavailable((until ? "UNTIL and " : "") + "DTSTART require a usable VTIMEZONE.");
  }
  if (event.expansionIssue) return unavailable(event.expansionIssue);
  const sameClock = (time: CalendarTime) => sameDomain(start, time) && comparisonSeconds(time, zone) !== undefined;
  const keyOf = (time: CalendarTime) => comparisonSeconds(time, zone)!;
  if (!event.exdates.every(sameClock) || !event.rdates.every(sameClock)) {
    return unavailable("RDATE and EXDATE must use the same supported time domain as DTSTART.");
  }
  const overrides = new Map<number, SemanticEvent>();
  for (const other of allEvents) {
    if (other === event || !event.uid || other.uid !== event.uid || other.calendarIndex !== event.calendarIndex) continue;
    if (!other.recurrenceId || other.expansionIssue) return unavailable(other.expansionIssue ?? "Multiple masters share this UID.");
    const id = getProperty(other.component, "RECURRENCE-ID");
    if (id && paramValue(id, "RANGE")) return unavailable("RECURRENCE-ID RANGE is preserved without expansion.");
    if (!sameClock(other.recurrenceId) || (other.start && !sameClock(other.start)) || other.rrule || other.rdates.length || other.exdates.length) {
      return unavailable("An override uses incompatible time semantics or another recurrence set.");
    }
    const key = keyOf(other.recurrenceId);
    if (overrides.has(key)) return unavailable("Multiple overrides share the same RECURRENCE-ID.");
    overrides.set(key, other);
  }
  const periods = new Map<number, CalendarTime>();
  for (const period of event.periods ?? []) {
    const end = period.end ?? applyDuration(period.start, period.duration!, zone);
    if (!end || !sameClock(end) || !sameClock(period.start) || keyOf(end) <= keyOf(period.start)) return unavailable("RDATE PERIOD cannot be resolved.");
    const key = keyOf(period.start);
    if (periods.has(key) && keyOf(periods.get(key)!) !== keyOf(end)) return unavailable("Conflicting RDATE PERIOD values.");
    periods.set(key, end);
  }

  const excluded = new Set(event.exdates.map(keyOf));
  const dates = new Map<number, CalendarTime>();
  let generated = 0;
  let truncated = false;
  let stopped = false;
  const maxYear = Math.min(9999, start.year + Math.min(years, 10) + 1);
  for (const time of candidateDays(start, rule, maxYear)) {
    if (options.budget && --options.budget.remaining < 0) return unavailable("Document recurrence work limit reached.");
    if (!inCalendarRange(time)) {
      truncated = true;
      stopped = true;
      break;
    }
    const wall = civilSeconds(time);
    const resolution = zone?.resolve(time);
    if (zone && !resolution) return unavailable("VTIMEZONE does not cover this occurrence.");
    const key = wall - (resolution?.offset ?? 0);
    if (until && key > civilSeconds(until)) {
      if (!generated) return unavailable("UNTIL precedes DTSTART.");
      stopped = true;
      break;
    }
    if (wall > horizon) {
      truncated = true;
      stopped = true;
      break;
    }
    // Explicit DTSTART counts first. Generated wall times inside a DST gap never consume COUNT.
    if (time !== start && resolution?.gap) continue;
    generated++;
    if (!excluded.has(key)) dates.set(key, time);
    if (rule?.count === generated) {
      stopped = true;
      break;
    }
    if (dates.size > limit) {
      truncated = true;
      stopped = true;
      break;
    }
  }
  // A bounded interval walk that never reached COUNT, UNTIL or a limit cannot prove the series ended.
  if (rule && !stopped) truncated = true;
  const extra = new Set<number>();
  for (const time of event.rdates) {
    const key = keyOf(time);
    if (excluded.has(key)) continue;
    if (civilSeconds(time) > horizon) {
      truncated = true;
      continue;
    }
    const prior = dates.get(key);
    if (prior && civilSeconds(prior) !== civilSeconds(time) && !periods.has(key)) {
      const a = instanceEnd(event, prior, zone), b = instanceEnd(event, time, zone);
      if (!a || !b || keyOf(a) !== keyOf(b)) return unavailable("Equivalent local starts have conflicting nominal ends.");
    }
    if (!prior || periods.has(key)) extra.add(key);
    if (!prior || extra.has(key) && zone?.resolve(prior)?.gap) dates.set(key, time);
  }
  for (const key of overrides.keys()) {
    if (!dates.has(key)) return unavailable(truncated ? "An override lies outside the verified preview." : "An override does not match the recurrence set.");
  }
  const instances: ExpandedInstance[] = [];
  for (const [key, time] of dates) {
    const override = overrides.get(key);
    if (override && !override.start && override.status !== "CANCELLED") return unavailable("An override has no DTSTART.");
    const actual = override?.start ?? time;
    const end = override ? instanceEnd(override, actual, zone) : periods.get(key) ?? instanceEnd(event, time, zone);
    if (!end) return unavailable("Occurrence end cannot be computed faithfully.");
    const status = override ? override.status : event.status;
    instances.push({
      recurrenceId: time.raw || formatTime(time),
      start: actual, end, status,
      source: override ? "override" : extra.has(key) ? "rdate" : "series",
      cancelled: status === "CANCELLED", overridePath: override?.path,
    });
  }
  instances.sort((a, b) => keyOf(a.start) - keyOf(b.start));
  truncated ||= instances.length > limit;
  const visible = instances.slice(0, limit);
  return { expandable: true, instances: visible, truncated, total: visible.length };
}
