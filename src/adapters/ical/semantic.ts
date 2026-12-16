import { decodeTextValue, getProperty, paramValue, type RawComponent, type RawDocument, type RawProperty } from "../../document/raw.js";
import { diag, type Diagnostic } from "../../diagnostics/diagnostics.js";
import { CORE_VEVENT_PROPERTIES, UNDERSTOOD_COMPONENTS, type SemanticCalendar, type SemanticEvent, type TimezoneInfo } from "../../domain/model.js";
import { civilSeconds, formatTime, parseDuration, parseTime, type CalendarTime } from "../../domain/time.js";
import { EXPANDABLE_FREQUENCIES, parseRruleParts, recurrenceIssue } from "../../domain/rrule.js";
import { applyDuration, sameDomain } from "../../domain/recurrence.js";
import { comparisonSeconds, type ZoneRules } from "../../domain/zone.js";
import { validateComponents } from "../../validation/components.js";

function parseEvent(child: RawComponent, calendarIndex: number, zones: Map<string, ZoneRules | undefined>, diagnostics: Diagnostic[]): SemanticEvent {
  const path = "VCALENDAR[" + calendarIndex + "]/VEVENT@line:" + child.line;
  const property = (key: string) => getProperty(child, key);
  const text = (key: string) => {
    const p = property(key);
    return p && decodeTextValue(p.value);
  };
  const evidence = diagnostics.length;
  const error = (code: string, message: string, name?: string) => {
    diagnostics.push(diag(code, "error", message, { sourcePath: name ? path + "/" + name : path }));
  };
  const preserved = (code: string, message: string) => {
    diagnostics.push(diag(code, "warning", message, { sourcePath: path, status: "PRESERVED" }));
  };
  function timeValue(p: RawProperty | undefined, value = p?.value, period = false): CalendarTime | undefined {
    if (!p || value === undefined) return undefined;
    const time = parseTime(value, paramValue(p, "TZID")).time;
    if (!time) {
      error("INVALID_TIME_VALUE", "Invalid " + p.name + " date or time.", p.name);
      return undefined;
    }
    const expected = period ? "PERIOD" : time.kind === "date" ? "DATE" : "DATE-TIME";
    if ((paramValue(p, "VALUE")?.toUpperCase() ?? "DATE-TIME") !== expected || period && time.kind === "date") {
      error("TIME_VALUE_MISMATCH", p.name + " disagrees with its declared or default VALUE type.", p.name);
    }
    if (time.kind === "offset") error("NUMERIC_OFFSET_TIME", "Numeric offsets are not RFC 5545 DATE-TIME values.", p.name);
    if (time.second === 60) preserved("LEAP_SECOND_UNVERIFIABLE", "A leap second is retained without a leap-second table.");
    if (time.tzid) {
      const zone = zones.get(time.tzid);
      const resolved = zone?.resolve(time);
      if (zone && !resolved) {
        diagnostics.push(diag("ZONE_COVERAGE_UNVERIFIABLE", "warning", "VTIMEZONE cannot resolve this local time.", { sourcePath: path, status: "BLOCKED" }));
      }
      if (resolved?.gap || resolved?.fold) {
        diagnostics.push(diag(resolved.gap ? "DST_GAP" : "DST_FOLD", "info",
          resolved.gap ? "The explicit wall time uses the offset before the gap." : "The explicit wall time uses the first occurrence.",
          { sourcePath: path + "/" + p.name }));
      }
    }
    return time;
  }

  const start = timeValue(property("DTSTART"));
  const end = timeValue(property("DTEND"));
  const duration = property("DURATION")?.value;
  const id = property("RECURRENCE-ID");
  const recurrenceId = timeValue(id);
  const zone = start?.tzid ? zones.get(start.tzid) : undefined;
  const range = id && paramValue(id, "RANGE")?.toUpperCase();
  if (range === "THISANDFUTURE") {
    if (!recurrenceId) error("RANGE_WITHOUT_RECURRENCE_ID", "RANGE=THISANDFUTURE requires a RECURRENCE-ID.");
  } else if (range !== undefined) {
    error("INVALID_RANGE", "Invalid recurrence range.");
  }

  let durationSeconds: number | undefined;
  if (property("DTEND") && duration !== undefined) error("DTEND_AND_DURATION", "VEVENT cannot contain both DTEND and DURATION.");
  if (start && end) {
    if (start.kind !== end.kind) {
      error("DTEND_TYPE_MISMATCH", "DTEND must match DTSTART value type and time form.");
    } else if (!sameDomain(start, end)) {
      preserved("END_ZONE_UNVERIFIABLE", "Cross-zone DTEND is retained without wall-clock comparison.");
    } else if (start.second !== 60 && end.second !== 60) {
      const a = comparisonSeconds(start, zone), b = comparisonSeconds(end, zone);
      if (a !== undefined && b !== undefined && b <= a) {
        error("DTEND_NOT_AFTER_DTSTART", "DTEND must be later than DTSTART.");
      }
    }
  }
  if (duration !== undefined) {
    const parsed = parseDuration(duration);
    if (!parsed.ok || parsed.seconds <= 0 || start?.kind === "date" && /T/i.test(duration)) {
      error("INVALID_DURATION", "Event duration must be positive and DATE permits only whole days or weeks.");
    } else {
      if (start?.kind !== "zoned" || parsed.nominalDays === 0) durationSeconds = parsed.seconds;
      if (start && !applyDuration(start, duration, zone)) preserved("DURATION_UNVERIFIABLE", "Duration end cannot be represented safely.");
    }
  } else if (!end && start) durationSeconds = start.kind === "date" ? 86400 : 0;

  const rrule = property("RRULE")?.value;
  if (rrule !== undefined) {
    const parsed = parseRruleParts(rrule);
    if (!parsed) error("INVALID_RRULE", "Malformed recurrence rule or illegal rule combination.");
    else {
      const issue = start && recurrenceIssue(start, parsed);
      if (issue) error("RRULE_START_MISMATCH", issue);
      if (parsed.unsupported.length || !EXPANDABLE_FREQUENCIES.includes(parsed.freq)) {
        preserved("RRULE_UNSUPPORTED", "This frequency or rule part is retained without expansion.");
      }
      if (parsed.until && start && !issue) {
        const until = parseTime(parsed.until).time!;
        const at = comparisonSeconds(start, zone);
        if (until.second === 60) preserved("LEAP_SECOND_UNVERIFIABLE", "UNTIL uses a leap second.");
        else if (at !== undefined && civilSeconds(until) < at) {
          error("UNTIL_BEFORE_DTSTART", "UNTIL precedes DTSTART.");
        }
      }
    }
  }
  const sequenceRaw = property("SEQUENCE")?.value;
  let sequence: number | undefined;
  if (sequenceRaw !== undefined) {
    if (!/^\+?\d+$/.test(sequenceRaw) || Number(sequenceRaw) > 2147483647) error("INVALID_SEQUENCE", "Invalid non-negative SEQUENCE.");
    else sequence = Number(sequenceRaw);
  }
  const extensionProperties = new Set<string>(), unknownProperties = new Set<string>(), timezoneRefs = new Set<string>();
  const rdates: CalendarTime[] = [], exdates: CalendarTime[] = [];
  const periods: NonNullable<SemanticEvent["periods"]> = [];
  const periodEnds = new Map<string, number>();
  let listCount = 0;
  for (const p of child.properties) {
    if (p.name.startsWith("X-")) extensionProperties.add(p.name);
    else if (!CORE_VEVENT_PROPERTIES.has(p.name)) unknownProperties.add(p.name);
    const tzid = paramValue(p, "TZID");
    if (tzid) timezoneRefs.add(tzid);
    if (p.name !== "RDATE" && p.name !== "EXDATE" || listCount > 8192) continue;
    for (const value of p.value.split(",")) {
      if (++listCount > 8192) {
        error("RECURRENCE_LIST_LIMIT", "More than 8192 RDATE and EXDATE entries.");
        break;
      }
      const period = p.name === "RDATE" && paramValue(p, "VALUE")?.toUpperCase() === "PERIOD";
      const fields = period ? value.split("/") : [value];
      const time = timeValue(p, fields[0], period);
      if (!time) continue;
      if (start && !sameDomain(start, time)) {
        if ((start.kind === "date") !== (time.kind === "date")) error("RECURRENCE_VALUE_TYPE", p.name + " has the wrong time type.");
        else preserved("RECURRENCE_DOMAIN_UNSUPPORTED", "Different recurrence time domains are retained without comparison.");
      }
      if (period) {
        const tail = fields[1] ?? "";
        const parsed = parseDuration(tail);
        if (fields.length !== 2 || parsed.ok && parsed.seconds <= 0) {
          error("INVALID_RDATE_PERIOD", "RDATE PERIOD requires a start and a later end or positive duration.");
          continue;
        }
        const rules = time.tzid ? zones.get(time.tzid) : undefined;
        const end = parsed.ok ? applyDuration(time, tail, rules) : timeValue(p, tail, true);
        const from = comparisonSeconds(time, rules);
        const to = end && sameDomain(time, end) ? comparisonSeconds(end, rules) : undefined;
        if (from === undefined || to === undefined || to <= from) {
          error("INVALID_RDATE_PERIOD", "RDATE PERIOD requires comparable endpoints and a positive span.");
          continue;
        }
        const key = JSON.stringify([time.kind, time.tzid, from]);
        if (periodEnds.has(key) && periodEnds.get(key) !== to) {
          error("CONFLICTING_RDATE_PERIOD", "RDATE PERIOD gives different ends for the same occurrence.");
          continue;
        }
        periodEnds.set(key, to);
        periods.push(parsed.ok ? { start: time, duration: tail } : { start: time, end });
      }
      (p.name === "RDATE" ? rdates : exdates).push(time);
    }
  }
  if (start?.kind === "zoned" && zone && duration && rdates.length) {
    const nominal = parseDuration(duration);
    if (nominal.ok && nominal.nominalDays) {
      const ends = new Map<number, number>();
      for (const t of [start, ...rdates]) {
        if (!sameDomain(start, t)) continue;
        const key = comparisonSeconds(t, zone);
        if (key === undefined || periodEnds.has(JSON.stringify([t.kind, t.tzid, key]))) continue;
        const end = applyDuration(t, duration, zone);
        const at = end && comparisonSeconds(end, zone);
        if (at === undefined || ends.has(key) && ends.get(key) !== at) {
          diagnostics.push(diag("RECURRENCE_END_UNVERIFIABLE", "warning", "A local recurrence start has no unambiguous nominal end.",
            { sourcePath: path, status: "BLOCKED" }));
          break;
        }
        ends.set(key, at);
      }
    }
  }
  for (const name of [...unknownProperties, ...extensionProperties]) {
    diagnostics.push(diag(name.startsWith("X-") ? "EXTENSION_PROPERTY" : "UNKNOWN_PROPERTY", "info",
      name + " is retained without interpretation.", { sourcePath: path + "/" + name, status: "PRESERVED" }));
  }
  if (start?.kind === "floating") {
    diagnostics.push(diag("FLOATING_TIME", "info", "Floating wall time has no inferred UTC instant.", { sourcePath: path }));
  }
  return {
    calendarIndex, path, uid: text("UID"), summary: text("SUMMARY"), location: text("LOCATION"),
    start, end, duration, durationSeconds,
    endSource: end ? "dtend" : duration !== undefined ? "duration" : start ? "default" : undefined,
    recurrenceId, range: range === "THISANDFUTURE" ? "THISANDFUTURE" : undefined, rrule, rdates, exdates, periods, status: property("STATUS")?.value.toUpperCase(), sequence,
    alarms: child.components.filter(c => c.name === "VALARM").length, recurrences: rdates.length + exdates.length,
    unknownProperties: [...unknownProperties], extensionProperties: [...extensionProperties], timezoneRefs: [...timezoneRefs],
    component: child, expansionIssue: diagnostics.slice(evidence).find(d => d.severity === "error" || d.status === "BLOCKED")?.message,
  };
}

export function parseSemantic(raw: RawDocument): { calendar: SemanticCalendar; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const events: SemanticEvent[] = [], timezones: TimezoneInfo[] = [];
  const counts: Record<string, number> = {};
  const unknownComponents = new Set<string>();
  function walk(component: RawComponent) {
    counts[component.name] = (counts[component.name] ?? 0) + 1;
    if (!UNDERSTOOD_COMPONENTS.has(component.name)) {
      unknownComponents.add(component.name);
      diagnostics.push(diag("UNKNOWN_COMPONENT", "info", component.name + " is retained without interpretation.", {
        sourcePath: component.name + "@line:" + component.line, status: "PRESERVED",
      }));
    }
    for (const child of component.components) walk(child);
  }
  const calendars = raw.components.filter(component => component.name === "VCALENDAR");
  if (calendars.length !== raw.components.length) diagnostics.push(diag("INVALID_ROOT", "error", "Only VCALENDAR may appear at the root."));
  if (calendars.length > 1) diagnostics.push(diag("MULTIPLE_VCALENDARS", "warning", "Each calendar is inspected in its own scope."));
  for (const [index, root] of calendars.entries()) {
    walk(root);
    const start = diagnostics.length;
    const checked = validateComponents(root, index, diagnostics);
    timezones.push(...checked.timezones);
    const invalid = new Map(diagnostics.slice(start).filter(d => d.severity === "error").map(d => [d.sourcePath, d.message]));
    const identities = new Map<string, SemanticEvent>(), masters = new Map<string, SemanticEvent>();
    const group: SemanticEvent[] = [];
    for (const child of root.components) {
      if (child.name !== "VEVENT") continue;
      const event = parseEvent(child, index, checked.definitions, diagnostics);
      event.expansionIssue ??= invalid.get(event.path);
      group.push(event);
      if (!event.uid) continue;
      if (!event.recurrenceId) masters.set(event.uid, event);
      const id = event.recurrenceId;
      const rules = id?.tzid ? checked.definitions.get(id.tzid) : undefined;
      const key = JSON.stringify([event.uid, id?.kind, id?.tzid, id && (comparisonSeconds(id, rules) ?? formatTime(id))]);
      const other = identities.get(key);
      if (other) {
        const message = "Conflicting components share UID and recurrence identity.";
        diagnostics.push(diag("DUPLICATE_EVENT_IDENTITY", "error", message, { sourcePath: event.path, status: "PRESERVED" }));
        other.expansionIssue = event.expansionIssue = message;
      }
      identities.set(key, event);
    }
    for (const event of group) {
      if (!event.uid || !event.recurrenceId) continue;
      const master = masters.get(event.uid);
      if (!master) {
        diagnostics.push(diag("OVERRIDE_UNVERIFIABLE", "warning", "No master in this calendar.", { sourcePath: event.path, status: "PRESERVED" }));
      } else if (master.start && !sameDomain(master.start, event.recurrenceId)) {
        diagnostics.push(diag("RECURRENCE_ID_MISMATCH", "error", "RECURRENCE-ID must identify the master time domain.", { sourcePath: event.path }));
      }
    }
    events.push(...group);
  }
  const root = calendars[0];
  return { calendar: {
    version: root && getProperty(root, "VERSION")?.value, prodid: root && getProperty(root, "PRODID")?.value,
    method: root && getProperty(root, "METHOD")?.value, timezones, events, counts, unknownComponents: [...unknownComponents],
  }, diagnostics };
}
