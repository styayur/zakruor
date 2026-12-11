import ICAL from "ical.js";
import { getProperties, getProperty, paramValue, type RawComponent, type RawDocument } from "../../document/raw.js";
import { diag, type Diagnostic } from "../../diagnostics/diagnostics.js";
import { CORE_VEVENT_PROPERTIES, type SemanticCalendar, type SemanticEvent, type TimezoneInfo } from "../../domain/model.js";
import { parseDuration, parseTime, type CalendarTime } from "../../domain/time.js";

const TIMEZONE_REF_PROPERTIES = new Set(["DTSTART", "DTEND", "DUE", "RECURRENCE-ID", "RDATE", "EXDATE", "UNTIL", "COMPLETED", "FREEBUSY"]);

function resolveTime(property: { value: string; params: { name: string; values: { value: string }[] }[] }, name: string, path: string, diagnostics: Diagnostic[]): CalendarTime | undefined {
  const tzid = property.params.find((param) => param.name === "TZID")?.values[0]?.value;
  const valueType = property.params.find((param) => param.name === "VALUE")?.values[0]?.value?.toUpperCase();
  if (valueType === "DATE" || valueType === "DATE-TIME") {
    // The lexical form decides; VALUE is advisory for our supported subset.
  }
  const parsed = parseTime(property.value.trim(), tzid);
  if (!parsed.ok || !parsed.time) {
    diagnostics.push(
      diag("INVALID_TIME_VALUE", "error", parsed.error ?? `Invalid ${name}.`, {
        sourcePath: `${path}/${name}`,
        originalValue: property.value,
      }),
    );
    return undefined;
  }
  if (parsed.time.kind === "offset") {
    diagnostics.push(
      diag("NUMERIC_OFFSET_TIME", "warning", `${name} uses a numeric UTC offset, which RFC 5545 does not define for this property; the offset is preserved but treated as fixed.`, {
        sourcePath: `${path}/${name}`,
        originalValue: property.value,
      }),
    );
  }
  return parsed.time;
}

function splitList(value: string): string[] {
  const result: string[] = [];
  let current = "";
  for (const ch of value) {
    if (ch === ",") {
      result.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
}

function resolveList(property: { value: string; params: { name: string; values: { value: string }[] }[] }, name: string, path: string, diagnostics: Diagnostic[]): CalendarTime[] {
  const tzid = paramValue(property as never, "TZID");
  const times: CalendarTime[] = [];
  for (const entry of splitList(property.value)) {
    if (entry.includes("/")) {
      diagnostics.push(
        diag("RDATE_PERIOD_UNSUPPORTED", "warning", `${name} contains a PERIOD value; only date-time values are understood.`, {
          sourcePath: `${path}/${name}`,
          originalValue: entry,
        }),
      );
      continue;
    }
    const parsed = parseTime(entry, tzid);
    if (!parsed.ok || !parsed.time) {
      diagnostics.push(
        diag("INVALID_TIME_VALUE", "error", parsed.error ?? `Invalid ${name} entry.`, {
          sourcePath: `${path}/${name}`,
          originalValue: entry,
        }),
      );
      continue;
    }
    times.push(parsed.time);
  }
  return times;
}

function validateRrule(component: RawComponent, path: string, diagnostics: Diagnostic[]): string | undefined {
  const property = getProperty(component, "RRULE");
  if (!property) return undefined;
  const value = property.value.trim().toUpperCase();
  if (!value.startsWith("FREQ=") || !/^FREQ=(SECONDLY|MINUTELY|HOURLY|DAILY|WEEKLY|MONTHLY|YEARLY)(;|$)/.test(value)) {
    diagnostics.push(
      diag("INVALID_RRULE", "error", "RRULE must start with a supported FREQ token.", {
        sourcePath: `${path}/RRULE`,
        originalValue: property.value,
      }),
    );
    return property.value;
  }
  try {
    ICAL.Recur.fromString(property.value);
  } catch (error) {
    diagnostics.push(
      diag("INVALID_RRULE", "error", `RRULE failed independent syntax validation: ${(error as Error).message}`, {
        sourcePath: `${path}/RRULE`,
        originalValue: property.value,
      }),
    );
  }
  return property.value;
}

export function parseSemantic(raw: RawDocument): { calendar: SemanticCalendar; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const calendars = raw.components.filter((component) => component.name === "VCALENDAR");
  const events: SemanticEvent[] = [];
  const timezones: TimezoneInfo[] = [];
  const counts: Record<string, number> = {};
  const unknownComponents = new Set<string>();

  const walk = (component: RawComponent, parentPath: string): void => {
    counts[component.name] = (counts[component.name] ?? 0) + 1;
    for (const child of component.components) {
      walk(child, `${parentPath}/${child.name}[${counts[child.name]}]`);
    }
  };

  const calendar = calendars[0];
  if (calendars.length > 1) {
    diagnostics.push(diag("MULTIPLE_VCALENDARS", "warning", "Document contains more than one VCALENDAR; all calendars are inspected."));
  }

  for (const [calIndex, calendarComponent] of calendars.entries()) {
    walk(calendarComponent, `VCALENDAR[${calIndex}]`);

    for (const child of calendarComponent.components) {
      if (child.name === "VTIMEZONE") {
        const tzids = getProperties(child, "TZID");
        for (const tzidProperty of tzids) {
          const tzid = tzidProperty.value.trim();
          const observanceCount = child.components.filter((c) => c.name === "STANDARD" || c.name === "DAYLIGHT").length;
          timezones.push({ tzid, hasDefinition: observanceCount > 0, observances: observanceCount, component: child });
          if (observanceCount === 0) {
            diagnostics.push(
              diag("EMPTY_VTIMEZONE", "warning", `VTIMEZONE "${tzid}" defines no STANDARD or DAYLIGHT observance.`, {
                sourcePath: `VTIMEZONE[${tzid}]`,
              }),
            );
          }
        }
        if (tzids.length === 0) {
          diagnostics.push(diag("VTIMEZONE_WITHOUT_TZID", "error", "VTIMEZONE without TZID cannot be referenced.", {}));
        }
        continue;
      }

      if (child.name !== "VEVENT") {
        if (child.name !== "VTODO" && child.name !== "VJOURNAL" && child.name !== "VFREEBUSY") {
          unknownComponents.add(child.name);
          diagnostics.push(
            diag("UNKNOWN_COMPONENT", "info", `Component ${child.name} is preserved but not understood semantically.`, {
              sourcePath: `${child.name}@line:${child.line}`,
              status: "PRESERVED",
            }),
          );
        }
        continue;
      }

      const path = `VCALENDAR[${calIndex}]/VEVENT@line:${child.line}`;
      const uidProperty = getProperty(child, "UID");
      const summaryProperty = getProperty(child, "SUMMARY");
      const locationProperty = getProperty(child, "LOCATION");
      const startProperty = getProperty(child, "DTSTART");
      const endProperty = getProperty(child, "DTEND");
      const durationProperty = getProperty(child, "DURATION");
      const recurrenceIdProperty = getProperty(child, "RECURRENCE-ID");
      const sequenceProperty = getProperty(child, "SEQUENCE");
      const statusProperty = getProperty(child, "STATUS");

      let start: CalendarTime | undefined;
      let end: CalendarTime | undefined;
      let endSource: SemanticEvent["endSource"];
      let durationSeconds: number | undefined;

      if (!startProperty) {
        diagnostics.push(
          diag("MISSING_DTSTART", "error", "VEVENT has no DTSTART; the event has no defined start.", { sourcePath: path }),
        );
      } else {
        start = resolveTime(startProperty, "DTSTART", path, diagnostics);
      }

      if (durationProperty && endProperty) {
        diagnostics.push(
          diag("DTEND_AND_DURATION", "error", "VEVENT must not contain both DTEND and DURATION.", { sourcePath: path }),
        );
      }

      if (endProperty) {
        end = resolveTime(endProperty, "DTEND", path, diagnostics);
        endSource = "dtend";
      } else if (durationProperty) {
        const parsed = parseDuration(durationProperty.value.trim());
        if (!parsed.ok || parsed.seconds === undefined) {
          diagnostics.push(
            diag("INVALID_DURATION", "error", parsed.error ?? "Invalid DURATION.", {
              sourcePath: `${path}/DURATION`,
              originalValue: durationProperty.value,
            }),
          );
        } else if (parsed.seconds < 0) {
          diagnostics.push(
            diag("NEGATIVE_DURATION", "error", "DURATION must not be negative.", {
              sourcePath: `${path}/DURATION`,
              originalValue: durationProperty.value,
            }),
          );
        } else {
          durationSeconds = parsed.seconds;
          endSource = "duration";
        }
      } else if (start) {
        endSource = "default";
        if (start.kind === "date") {
          durationSeconds = 86_400;
        } else {
          durationSeconds = 0;
        }
      }

      let recurrenceId: CalendarTime | undefined;
      if (recurrenceIdProperty) {
        recurrenceId = resolveTime(recurrenceIdProperty, "RECURRENCE-ID", path, diagnostics);
      }

      const rdates = getProperties(child, "RDATE").flatMap((property) => resolveList(property, "RDATE", path, diagnostics));
      const exdates = getProperties(child, "EXDATE").flatMap((property) => resolveList(property, "EXDATE", path, diagnostics));
      const rrule = validateRrule(child, path, diagnostics);

      let sequence: number | undefined;
      if (sequenceProperty) {
        const parsed = Number(sequenceProperty.value.trim());
        if (!Number.isInteger(parsed) || parsed < 0) {
          diagnostics.push(
            diag("INVALID_SEQUENCE", "warning", "SEQUENCE must be a non-negative integer; it is preserved verbatim.", {
              sourcePath: `${path}/SEQUENCE`,
              originalValue: sequenceProperty.value,
            }),
          );
        } else {
          sequence = parsed;
        }
      }

      if (start && end && start.kind === "date" && end.kind === "date") {
        if (end.year * 10000 + end.month * 100 + end.day <= start.year * 10000 + start.month * 100 + start.day) {
          diagnostics.push(
            diag("DTEND_NOT_AFTER_DTSTART", "error", "All-day event DTEND must be later than DTSTART.", { sourcePath: path }),
          );
        }
      } else if (start && end) {
        const startKey = start.year * 1e10 + start.month * 1e8 + start.day * 1e6 + start.hour * 1e4 + start.minute * 100 + start.second;
        const endKey = end.year * 1e10 + end.month * 1e8 + end.day * 1e6 + end.hour * 1e4 + end.minute * 100 + end.second;
        if (endKey < startKey) {
          diagnostics.push(
            diag("DTEND_BEFORE_DTSTART", "error", "DTEND is earlier than DTSTART.", { sourcePath: path }),
          );
        }
      }

      const unknownProperties: string[] = [];
      const extensionProperties: string[] = [];
      const timezoneRefs = new Set<string>();
      for (const property of child.properties) {
        if (property.name.startsWith("X-")) extensionProperties.push(property.name);
        else if (!CORE_VEVENT_PROPERTIES.has(property.name) && !property.name.startsWith("DTSTAMP")) unknownProperties.push(property.name);
        if (TIMEZONE_REF_PROPERTIES.has(property.name)) {
          const tzid = paramValue(property, "TZID");
          if (tzid) timezoneRefs.add(tzid);
        }
      }
      for (const name of new Set(unknownProperties)) {
        diagnostics.push(
          diag("UNKNOWN_PROPERTY", "info", `Property ${name} is preserved but not interpreted.`, {
            sourcePath: `${path}/${name}`,
            status: "PRESERVED",
          }),
        );
      }
      for (const name of new Set(extensionProperties)) {
        diagnostics.push(
          diag("EXTENSION_PROPERTY", "info", `${name} is an extension property and is preserved verbatim.`, {
            sourcePath: `${path}/${name}`,
            status: "PRESERVED",
          }),
        );
      }

      const alarms = child.components.filter((c) => c.name === "VALARM").length;
      for (const tzid of timezoneRefs) {
        const defined = timezones.some((zone) => zone.tzid === tzid);
        if (!defined) {
          diagnostics.push(
            diag("TZID_WITHOUT_VTIMEZONE", "warning", `TZID "${tzid}" is referenced but the document defines no VTIMEZONE for it.`, {
              sourcePath: path,
              originalValue: tzid,
              status: "PRESERVED",
            }),
          );
        }
      }

      if (start?.kind === "floating") {
        diagnostics.push(
          diag("FLOATING_TIME", "info", "Event uses floating local time (no timezone); no UTC instant is inferred.", {
            sourcePath: path,
            status: "PRESERVED",
          }),
        );
      }

      if (recurrenceId && !uidProperty) {
        diagnostics.push(diag("RECURRENCE_OVERRIDE_WITHOUT_UID", "warning", "Instance override has no UID to link it to a series.", { sourcePath: path }));
      }

      events.push({
        path,
        uid: uidProperty?.value.trim(),
        summary: summaryProperty?.value,
        location: locationProperty?.value,
        start,
        end,
        endSource,
        durationSeconds,
        recurrenceId,
        rrule,
        rdates,
        exdates,
        status: statusProperty?.value.trim().toUpperCase(),
        sequence,
        alarms,
        recurrences: rdates.length + exdates.length,
        unknownProperties,
        extensionProperties,
        timezoneRefs: [...timezoneRefs],
        component: child,
      });
    }
  }

  const knownTzids = new Set(timezones.map((zone) => zone.tzid));
  for (const event of events) {
    for (const tzid of event.timezoneRefs) {
      if (!knownTzids.has(tzid)) {
        // Already reported per event; nothing inferred.
      }
    }
  }

  const identity = new Map<string, number>();
  for (const event of events) {
    if (!event.uid) continue;
    const key = `${event.uid}|${event.recurrenceId ? event.recurrenceId.raw : ""}`;
    const count = (identity.get(key) ?? 0) + 1;
    identity.set(key, count);
    if (count === 2) {
      diagnostics.push(
        diag("DUPLICATE_EVENT_IDENTITY", "warning", `More than one component shares UID "${event.uid}" and the same recurrence identity.`, {
          sourcePath: event.path,
          status: "PRESERVED",
        }),
      );
    }
  }

  try {
    ICAL.parse(raw.text);
  } catch (error) {
    diagnostics.push(
      diag("ICALJS_PARSE_FAILED", "warning", `Independent parser (ical.js) rejected the document: ${(error as Error).message}. Zakruor's lenient structural model is still available.`),
    );
  }

  const versionProperty = calendar ? getProperty(calendar, "VERSION") : undefined;
  const prodidProperty = calendar ? getProperty(calendar, "PRODID") : undefined;
  const methodProperty = calendar ? getProperty(calendar, "METHOD") : undefined;
  if (calendar) {
    if (!versionProperty) diagnostics.push(diag("MISSING_VERSION", "warning", "VCALENDAR has no VERSION property."));
    else if (versionProperty.value.trim() !== "2.0") {
      diagnostics.push(
        diag("UNSUPPORTED_VERSION", "warning", `VCALENDAR VERSION ${versionProperty.value} is preserved but only 2.0 semantics are understood.`, {
          originalValue: versionProperty.value,
          status: "PRESERVED",
        }),
      );
    }
  }

  const semantic: SemanticCalendar = {
    version: versionProperty?.value.trim(),
    prodid: prodidProperty?.value.trim(),
    method: methodProperty?.value.trim(),
    timezones,
    events,
    counts,
    unknownComponents: [...unknownComponents],
  };

  return { calendar: semantic, diagnostics };
}
