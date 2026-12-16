import { diag, type Diagnostic } from "../diagnostics/diagnostics.js";
import { decodeTextValue, getProperty, paramValue, type RawComponent } from "../document/raw.js";
import { CORE_VEVENT_PROPERTIES, UNDERSTOOD_COMPONENTS, UNDERSTOOD_PROPERTIES, type TimezoneInfo } from "../domain/model.js";
import { parseRruleParts } from "../domain/rrule.js";
import { parseDuration, parseTime, parseUtcOffset } from "../domain/time.js";
import { compileZone, type ZoneRules } from "../domain/zone.js";

const allowedChildren = new Map([
  ["VCALENDAR", ["VEVENT", "VTIMEZONE", "VTODO", "VJOURNAL", "VFREEBUSY"]],
  ["VTIMEZONE", ["STANDARD", "DAYLIGHT"]],
  ["VEVENT", ["VALARM"]], ["VTODO", ["VALARM"]],
]);

const eventSingles = [...CORE_VEVENT_PROPERTIES].filter((name) =>
  !["ATTACH", "ATTENDEE", "CATEGORIES", "COMMENT", "CONTACT", "EXDATE", "REQUEST-STATUS", "RELATED-TO", "RESOURCES", "RDATE"].includes(name));
const observance = ["DTSTART", "TZOFFSETFROM", "TZOFFSETTO", "RRULE"];
const singles = new Map([
  ["VCALENDAR", ["VERSION", "PRODID", "CALSCALE", "METHOD"]],
  ["VEVENT", eventSingles],
  ["VTIMEZONE", ["TZID", "LAST-MODIFIED", "TZURL"]],
  ["STANDARD", observance], ["DAYLIGHT", observance],
  ["VALARM", ["ACTION", "TRIGGER", "DURATION", "REPEAT", "SUMMARY", "DESCRIPTION"]],
]);
const allowedNames = new Map([
  ["VCALENDAR", singles.get("VCALENDAR")!],
  ["VEVENT", [...CORE_VEVENT_PROPERTIES]],
  ["VTIMEZONE", singles.get("VTIMEZONE")!],
  ["STANDARD", [...observance, "TZNAME", "RDATE", "COMMENT"]],
  ["DAYLIGHT", [...observance, "TZNAME", "RDATE", "COMMENT"]],
  ["VALARM", [...singles.get("VALARM")!, "ATTACH", "ATTENDEE"]],
]);

const valueTypes = new Map<string, string[]>();
for (const [value, names] of [
  ["TEXT", "PRODID VERSION METHOD UID SUMMARY DESCRIPTION LOCATION STATUS ACTION TZID TZNAME TRANSP CLASS CATEGORIES COMMENT CONTACT RELATED-TO RESOURCES REQUEST-STATUS CALSCALE"],
  ["DATE-TIME", "DTSTAMP LAST-MODIFIED CREATED COMPLETED"],
  ["DATE-TIME DATE", "DTSTART DTEND EXDATE RECURRENCE-ID DUE"],
  ["DATE-TIME DATE PERIOD", "RDATE"],
  ["DURATION", "DURATION"], ["DURATION DATE-TIME", "TRIGGER"],
  ["UTC-OFFSET", "TZOFFSETFROM TZOFFSETTO"], ["RECUR", "RRULE"],
  ["CAL-ADDRESS", "ORGANIZER ATTENDEE"], ["URI", "URL TZURL"],
  ["URI BINARY", "ATTACH"], ["INTEGER", "REPEAT SEQUENCE PRIORITY"], ["FLOAT", "GEO"],
] as const) {
  for (const name of names.split(" ")) valueTypes.set(name, value.split(" "));
}

function validateAlarm(component: RawComponent, parent: RawComponent, error: (code: string, message: string) => void): void {
  const property = (name: string) => getProperty(component, name);
  const action = property("ACTION")?.value.toUpperCase();
  const trigger = property("TRIGGER");
  if (!action || !trigger) error("ALARM_REQUIRED", "VALARM requires ACTION and TRIGGER.");
  if (action === "AUDIO" && (component.properties.filter(p => p.name === "ATTACH").length > 1 || property("DESCRIPTION"))) {
    error("ALARM_AUDIO", "AUDIO permits one attachment and no DESCRIPTION.");
  }
  if ((action === "DISPLAY" || action === "EMAIL") && !property("DESCRIPTION")) {
    error("ALARM_DESCRIPTION", "DISPLAY and EMAIL require DESCRIPTION.");
  }
  if (action === "DISPLAY" && property("ATTACH")) error("ALARM_DISPLAY", "DISPLAY cannot carry attachments.");
  if (action === "EMAIL" && (!property("SUMMARY") || !property("ATTENDEE"))) {
    error("ALARM_EMAIL", "EMAIL requires SUMMARY and ATTENDEE.");
  }
  if (action && ["DISPLAY", "AUDIO"].includes(action) && (property("ATTENDEE") || property("SUMMARY"))) {
    error("ALARM_PROPERTIES", "ATTENDEE and SUMMARY require an email alarm.");
  }
  const repeat = property("REPEAT"), duration = property("DURATION");
  const period = duration && parseDuration(duration.value);
  if (!!repeat !== !!duration || repeat && (!/^\+?\d+$/.test(repeat.value) || Number(repeat.value) > 2147483647) ||
      period && (!period.ok || period.seconds <= 0)) {
    error("ALARM_REPEAT", "REPEAT requires a non-negative integer and a positive DURATION together.");
  }
  if (!trigger) return;
  const related = paramValue(trigger, "RELATED")?.toUpperCase();
  if (paramValue(trigger, "VALUE")?.toUpperCase() === "DATE-TIME") {
    if (related !== undefined || parseTime(trigger.value).time?.kind !== "utc") {
      error("ALARM_TRIGGER", "Absolute TRIGGER requires UTC and forbids RELATED.");
    }
  } else {
    if (!parseDuration(trigger.value).ok || related !== undefined && !["START", "END"].includes(related)) {
      error("ALARM_TRIGGER", "Relative TRIGGER requires a duration and RELATED=START or END.");
    }
    const start = getProperty(parent, "DTSTART");
    const end = getProperty(parent, parent.name === "VTODO" ? "DUE" : "DTEND");
    if (related === "END" ? !(end || start && getProperty(parent, "DURATION")) : !start) {
      error("ALARM_ANCHOR", "Relative TRIGGER lacks its required anchor.");
    }
  }
}

export function validateComponents(root: RawComponent, calendarIndex: number, diagnostics: Diagnostic[]) {
  const timezones: TimezoneInfo[] = [];
  const definitions = new Map<string, ZoneRules | undefined>();
  const required = new Map<string, string>();
  const method = getProperty(root, "METHOD");
  function visit(component: RawComponent, parent?: RawComponent): void {
    const { name } = component;
    const sourcePath = "VCALENDAR[" + calendarIndex + "]/" + name + "@line:" + component.line;
    const zone = ["VTIMEZONE", "STANDARD", "DAYLIGHT"].includes(name);
    const error = (code: string, message: string) => {
      diagnostics.push(diag(code, "error", message, { sourcePath, status: zone ? "BLOCKED" : undefined }));
    };
    const property = (key: string) => getProperty(component, key);
    const requireValue = (key: string) => {
      if (!property(key)?.value.trim()) error("MISSING_" + key, name + " requires " + key + ".");
    };
    if (parent && !allowedChildren.get(parent.name)?.includes(name) &&
        (parent.name !== "VCALENDAR" && UNDERSTOOD_COMPONENTS.has(parent.name) || UNDERSTOOD_COMPONENTS.has(name))) {
      error("INVALID_NESTING", name + " cannot be nested under " + parent.name + ".");
    }
    if (["VTODO", "VJOURNAL", "VFREEBUSY"].includes(name)) {
      diagnostics.push(diag("COMPONENT_UNSUPPORTED", "info", name + " is retained structurally.", { sourcePath, status: "PRESERVED" }));
    }
    const seen = new Set<string>();
    for (const p of component.properties) {
      if (seen.has(p.name) && singles.get(name)?.includes(p.name)) error("DUPLICATE_PROPERTY", name + " repeats " + p.name + ".");
      seen.add(p.name);
      if (allowedNames.has(name) && UNDERSTOOD_PROPERTIES.has(p.name) && !allowedNames.get(name)!.includes(p.name)) {
        error("MISPLACED_PROPERTY", p.name + " is not a property of " + name + ".");
      }
      if (name !== "VEVENT" && !UNDERSTOOD_PROPERTIES.has(p.name)) {
        diagnostics.push(diag("UNKNOWN_PROPERTY", "info", p.name + " is retained without interpretation.", { sourcePath, status: "PRESERVED" }));
      }
      const params = new Set<string>();
      for (const param of p.params) {
        if (["TZID", "VALUE", "RANGE", "RELATED"].includes(param.name) &&
            (params.has(param.name) || param.values.length !== 1 || !param.values[0]?.value)) {
          error("INVALID_PARAMETER", p.name + " requires a single " + param.name + " value.");
        }
        params.add(param.name);
      }
      const type = paramValue(p, "VALUE")?.toUpperCase();
      if (type !== undefined && valueTypes.has(p.name) && !valueTypes.get(p.name)!.includes(type)) {
        error("VALUE_TYPE", p.name + " cannot use VALUE=" + type + ".");
      }
      const tzid = paramValue(p, "TZID");
      if (tzid !== undefined) {
        if (!["DTSTART", "DTEND", "RDATE", "EXDATE", "RECURRENCE-ID", "DUE"].includes(p.name) || zone) {
          error("INVALID_TZID", "TZID cannot occur on " + name + "/" + p.name + ".");
        }
        required.set(tzid, sourcePath);
      }
      if (["DTSTAMP", "CREATED", "LAST-MODIFIED"].includes(p.name)) {
        const stamp = parseTime(p.value).time;
        if (stamp?.kind !== "utc") error("INVALID_UTC_TIME", p.name + " requires a UTC DATE-TIME.");
        else if (stamp.second === 60) diagnostics.push(diag("LEAP_SECOND_UNVERIFIABLE", "warning",
          "A leap second is retained without a leap-second table.", { sourcePath, status: "PRESERVED" }));
      }
      if (["STANDARD", "DAYLIGHT"].includes(name)) {
        if (["DTSTART", "RDATE"].includes(p.name) && (type && type !== "DATE-TIME" ||
            (p.name === "DTSTART" ? [p.value] : p.value.split(",")).some(v => parseTime(v).time?.kind !== "floating"))) {
          error("INVALID_OBSERVANCE_TIME", p.name + " requires local DATE-TIME values without TZID.");
        }
        if (["TZOFFSETFROM", "TZOFFSETTO"].includes(p.name) && parseUtcOffset(p.value) === undefined) {
          error("INVALID_UTC_OFFSET", p.name + " is not a legal UTC offset.");
        }
        if (p.name === "RRULE") {
          const rule = parseRruleParts(p.value);
          if (!rule || rule.until && parseTime(rule.until).time?.kind !== "utc") error("INVALID_ZONE_RULE", "Invalid observance RRULE or non-UTC UNTIL.");
        }
        if (p.name === "TZNAME" && !p.value) error("INVALID_TZNAME", "TZNAME is empty.");
      }
    }
    if (name === "VCALENDAR") {
      requireValue("VERSION");
      requireValue("PRODID");
      if (property("METHOD") && !/^[A-Za-z0-9-]+$/.test(property("METHOD")!.value)) error("INVALID_METHOD", "Invalid METHOD token.");
      if (property("VERSION") && property("VERSION")!.value !== "2.0") error("UNSUPPORTED_VERSION", "Only VERSION 2.0 is supported.");
      if (property("CALSCALE") && property("CALSCALE")!.value.toUpperCase() !== "GREGORIAN") error("UNSUPPORTED_CALSCALE", "Only the Gregorian calendar is supported.");
      if (!component.components.length && !timezones.length) error("EMPTY_CALENDAR", "VCALENDAR requires at least one component.");
    } else if (name === "VEVENT") {
      requireValue("UID");
      requireValue("DTSTAMP");
      if (!method || property("RRULE") || property("RDATE")) requireValue("DTSTART");
      const status = property("STATUS");
      if (status && !["CONFIRMED", "TENTATIVE", "CANCELLED"].includes(status.value.toUpperCase())) error("INVALID_STATUS", "Invalid VEVENT STATUS.");
    } else if (name === "VALARM" && parent) {
      validateAlarm(component, parent, error);
      const action = property("ACTION")?.value.toUpperCase();
      if (action && !["AUDIO", "DISPLAY", "EMAIL"].includes(action)) {
        diagnostics.push(diag("ALARM_UNSUPPORTED", "warning", "Alarm action is not interpreted.", { sourcePath, status: "PRESERVED" }));
      }
    } else if (name === "VTIMEZONE") {
      const tzid = decodeTextValue(property("TZID")?.value ?? "");
      if (!tzid.trim()) error("VTIMEZONE_WITHOUT_TZID", "VTIMEZONE requires TZID.");
      if (!component.components.length) error("EMPTY_VTIMEZONE", "VTIMEZONE requires STANDARD or DAYLIGHT.");
      if (definitions.has(tzid)) error("DUPLICATE_TZID", "VTIMEZONE must be unique within its calendar.");
    } else if (name === "STANDARD" || name === "DAYLIGHT") {
      for (const key of ["DTSTART", "TZOFFSETFROM", "TZOFFSETTO"]) requireValue(key);
    }
    for (const child of component.components) visit(child, component);
  }

  const tzname = (component: RawComponent | undefined) => {
    const value = component && getProperty(component, "TZNAME")?.value;
    return value === undefined ? undefined : decodeTextValue(value);
  };
  for (const zone of root.components.filter(child => child.name === "VTIMEZONE")) {
    const tzid = decodeTextValue(getProperty(zone, "TZID")?.value ?? "");
    const start = diagnostics.length;
    visit(zone, root);
    const valid = !diagnostics.slice(start).some(d => d.severity === "error");
    const rules = valid ? compileZone(zone) : undefined;
    if (valid && !rules) {
      diagnostics.push(diag("ZONE_RULES_UNSUPPORTED", "warning", "The VTIMEZONE rules are retained but cannot be computed.", {
        sourcePath: "VTIMEZONE@line:" + zone.line, status: "PRESERVED",
      }));
    }
    definitions.set(tzid, rules);
    const standard = zone.components.find(child => child.name === "STANDARD");
    const daylight = zone.components.find(child => child.name === "DAYLIGHT");
    timezones.push({ calendarIndex, tzid, hasDefinition: valid, observances: zone.components.length, component: zone,
      standard: tzname(standard), daylight: tzname(daylight) });
  }
  visit({ ...root, components: root.components.filter(child => child.name !== "VTIMEZONE") });
  for (const [tzid, sourcePath] of required) {
    if (!definitions.has(tzid)) {
      diagnostics.push(diag("TZID_WITHOUT_VTIMEZONE", "error", "TZID has no VTIMEZONE in this calendar.", { sourcePath, originalValue: tzid, status: "BLOCKED" }));
    } else if (!definitions.get(tzid)) {
      diagnostics.push(diag("ZONE_UNVERIFIABLE", "warning", "The referenced VTIMEZONE could not be verified.", { sourcePath, status: "BLOCKED" }));
    }
  }
  return { timezones, definitions };
}
