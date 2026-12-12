import { parseRaw, type RawDocument, type RawParseOptions } from "../document/raw.js";
import { diag, type Diagnostic } from "../diagnostics/diagnostics.js";
import { parseSemantic } from "../adapters/ical/semantic.js";
import { expandRecurrence } from "../domain/recurrence.js";
import { compileZone } from "../domain/zone.js";
import { formatTime, type CalendarTime } from "../domain/time.js";
import type { ExpansionResult, SemanticEvent } from "../domain/model.js";
import { VERSION } from "../version.js";

export interface TimeView {
  kind: CalendarTime["kind"];
  value: string;
  timezone?: string;
  utcInstant?: string;
}

export interface RecurrenceView {
  expandable: boolean;
  reason?: string;
  total: number;
  truncated: boolean;
  cancelled: number;
  overrides: number;
  instances: { recurrenceId: string; start: TimeView; end?: TimeView; status?: string; source: string; cancelled: boolean }[];
}

export interface EventView {
  path: string;
  uid?: string;
  summary?: string;
  location?: string;
  start?: TimeView;
  end?: TimeView;
  endSource?: string;
  recurring: boolean;
  rrule?: string;
  recurrence?: RecurrenceView;
  status?: string;
  sequence?: number;
  alarms: number;
  unknownProperties: string[];
  extensionProperties: string[];
  timezoneRefs: string[];
}

export interface InspectionResult {
  format: "ical";
  engine: { name: "zakruor"; version: string };
  ok: boolean;
  input: { sha256: string; bytes: number; lineEnding: string };
  calendar: {
    version?: string;
    prodid?: string;
    method?: string;
    counts: Record<string, number>;
    unknownComponents: string[];
    timezones: { tzid: string; hasDefinition: boolean; observances: number; referenced: boolean; standard?: string; daylight?: string }[];
  } | null;
  events: EventView[];
  diagnostics: Diagnostic[];
  capabilities: {
    understood: string[];
    preserved: string[];
    unsupported: string[];
    notes: string[];
  };
  document: RawDocument | null;
}

export function timeView(time: CalendarTime | undefined): TimeView | undefined {
  if (!time) return undefined;
  const view: TimeView = { kind: time.kind, value: time.raw || formatTime(time) };
  if (time.tzid) view.timezone = time.tzid;
  if (time.kind === "utc") view.utcInstant = formatTime(time);
  if (time.kind === "offset" && time.offsetMinutes !== undefined) {
    const sign = time.offsetMinutes < 0 ? "-" : "+";
    const abs = Math.abs(time.offsetMinutes);
    view.timezone = `${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
  }
  return view;
}

function recurrenceView(result: ExpansionResult, limit = 10): RecurrenceView {
  return {
    expandable: result.expandable,
    reason: result.reason,
    total: result.total,
    truncated: result.truncated,
    cancelled: result.instances.filter((instance) => instance.cancelled).length,
    overrides: result.instances.filter((instance) => instance.source === "override").length,
    instances: result.instances.slice(0, limit).map((instance) => ({
      recurrenceId: instance.recurrenceId,
      start: timeView(instance.start)!,
      end: timeView(instance.end),
      status: instance.status,
      source: instance.source,
      cancelled: instance.cancelled,
    })),
  };
}

function hasRecurrence(event: SemanticEvent): boolean {
  return event.rrule !== undefined || event.component.properties.some(p => p.name === "RDATE" || p.name === "EXDATE");
}

function eventView(event: SemanticEvent, recurrence: RecurrenceView | null, isSeries: boolean): EventView {
  return {
    path: event.path,
    uid: event.uid,
    summary: event.summary,
    location: event.location,
    start: timeView(event.start),
    end: timeView(event.end),
    endSource: event.endSource,
    recurring: hasRecurrence(event),
    rrule: event.rrule,
    recurrence: isSeries && recurrence ? recurrence : undefined,
    status: event.status,
    sequence: event.sequence,
    alarms: event.alarms,
    unknownProperties: [...new Set(event.unknownProperties)],
    extensionProperties: [...new Set(event.extensionProperties)],
    timezoneRefs: event.timezoneRefs,
  };
}

export function inspectParsed(document: RawDocument, diagnostics: Diagnostic[], options: { maxInstances?: number; instancePreview?: number } = {}): InspectionResult {
  const semantic = parseSemantic(document);
  diagnostics.push(...semantic.diagnostics);
  const calendar = semantic.calendar;
  const zoneKey = (index: number | undefined, name?: string) => JSON.stringify([index, name]);
  const referencedTzids = new Set(calendar.events.flatMap(event => event.timezoneRefs.map(tzid => zoneKey(event.calendarIndex, tzid))));
  const zones = new Map(calendar.timezones.map(item => [
    zoneKey(item.calendarIndex, item.tzid), item.hasDefinition && item.component ? compileZone(item.component) : undefined,
  ]));
  const seriesKey = (event: SemanticEvent) => JSON.stringify([event.calendarIndex, event.uid]);
  const series = new Map<string, SemanticEvent[]>();
  for (const event of calendar.events) {
    if (!event.uid) continue;
    const key = seriesKey(event);
    const group = series.get(key) ?? [];
    group.push(event);
    series.set(key, group);
  }
  const budget = { remaining: 100_000 };
  const views: EventView[] = [];
  for (const event of calendar.events) {
    const isSeries = Boolean(event.uid && !event.recurrenceId) && hasRecurrence(event);
    let expansion: ExpansionResult | null = null;
    if (isSeries) {
      expansion = expandRecurrence(event, series.get(seriesKey(event)) ?? [], {
        maxInstances: options.maxInstances, zone: zones.get(zoneKey(event.calendarIndex, event.start?.tzid)), budget,
      });
      if (!expansion.expandable) {
        diagnostics.push(
          diag("RECURRENCE_NOT_EXPANDED", "warning", expansion.reason ?? "Recurrence is preserved but not expanded.", {
            sourcePath: event.path,
            status: "PRESERVED",
          }),
        );
      }
      if (expansion.expandable && expansion.truncated) {
        diagnostics.push(
          diag("RECURRENCE_TRUNCATED", "info", "Recurrence expansion stopped at the configured limit.", {
            sourcePath: event.path,
          }),
        );
      }
    }
    views.push(eventView(event, expansion ? recurrenceView(expansion, options.instancePreview ?? 10) : null, isSeries));
  }

  const preserved = new Set<string>();
  const unsupported = new Set<string>();
  for (const event of calendar.events) {
    for (const name of event.unknownProperties) preserved.add(`property ${name} (verbatim)`);
    for (const name of event.extensionProperties) preserved.add(`extension ${name} (verbatim)`);
    if (event.start?.kind === "floating") preserved.add("floating local time (no UTC instant inferred)");
    for (const tzid of event.timezoneRefs) {
      if (!zones.has(zoneKey(event.calendarIndex, tzid))) preserved.add(`TZID ${tzid} without VTIMEZONE`);
    }
  }
  for (const name of calendar.unknownComponents) preserved.add(`component ${name} (verbatim)`);
  for (const diagnostic of diagnostics) {
    if (diagnostic.code === "RECURRENCE_NOT_EXPANDED" || diagnostic.code.includes("UNSUPPORTED")) unsupported.add(diagnostic.message);
  }

  const understood: string[] = [
    "iCalendar 2.0 structural parsing (RFC 5545 content lines)",
    "VEVENT identity, UID, SEQUENCE, STATUS",
    "DTSTART / DTEND / DURATION time semantics (DATE, FLOATING, ZONED, UTC)",
    "VTIMEZONE references and supported observance rules",
    "VALARM structure and trigger constraints",
    "jCal conversion (RFC 7265 subset)",
    "DAILY, WEEKLY, MONTHLY and YEARLY recurrence expansion with BYMONTH, BYWEEKNO, BYYEARDAY, BYMONTHDAY, BYDAY and BYSETPOS within declared limits; RECURRENCE-ID overrides with and without RANGE=THISANDFUTURE, RDATE PERIOD and EXDATE",
  ];
  const notes = [
    "Preserved data is carried verbatim; it is not proof that a target calendar understands it.",
    "No UTC instant is inferred for floating or zoned times.",
    "DST arithmetic uses supported VTIMEZONE definitions in this calendar. No system zone database is used.",
  ];

  const counts = { error: 0, warning: 0, info: 0 };
  for (const diagnostic of diagnostics) counts[diagnostic.severity] += 1;

  return {
    format: "ical",
    engine: { name: "zakruor", version: VERSION },
    ok: document !== null && counts.error === 0,
    input: { sha256: document.sha256, bytes: document.bytes.byteLength, lineEnding: document.lineEnding },
    calendar: {
      version: calendar.version,
      prodid: calendar.prodid,
      method: calendar.method,
      counts: calendar.counts,
      unknownComponents: calendar.unknownComponents,
      timezones: calendar.timezones.map((zone) => ({
        tzid: zone.tzid,
        hasDefinition: zone.hasDefinition,
        observances: zone.observances,
        standard: zone.standard,
        daylight: zone.daylight,
        referenced: referencedTzids.has(zoneKey(zone.calendarIndex, zone.tzid)),
      })),
    },
    events: views,
    diagnostics,
    capabilities: {
      understood,
      preserved: [...preserved],
      unsupported: [...unsupported],
      notes,
    },
    document,
  };
}

export function inspectCalendar(input: string | Uint8Array, options: RawParseOptions & { maxInstances?: number } = {}): InspectionResult {
  const { maxInstances, ...limits } = options;
  const raw = parseRaw(input, limits);
  const diagnostics = [...raw.diagnostics];
  if (!raw.document) {
    return {
      format: "ical",
      engine: { name: "zakruor", version: VERSION },
      ok: false,
      input: { sha256: "", bytes: typeof input === "string" ? new TextEncoder().encode(input).byteLength : input.byteLength, lineEnding: "" },
      calendar: null,
      events: [],
      diagnostics,
      capabilities: { understood: [], preserved: [], unsupported: [], notes: [] },
      document: null,
    };
  }
  return inspectParsed(raw.document, diagnostics, { maxInstances });
}
