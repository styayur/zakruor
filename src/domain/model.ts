import type { RawComponent } from "../document/raw.js";
import type { CalendarTime } from "./time.js";

export interface TimezoneInfo {
  calendarIndex?: number;
  tzid: string;
  hasDefinition: boolean;
  observances: number;
  component?: RawComponent;
  standard?: string;
  daylight?: string;
}

export interface SemanticEvent {
  calendarIndex?: number;
  expansionIssue?: string;
  path: string;
  uid?: string;
  summary?: string;
  location?: string;
  start?: CalendarTime;
  end?: CalendarTime;
  endSource?: "dtend" | "duration" | "default";
  durationSeconds?: number;
  duration?: string;
  recurrenceId?: CalendarTime;
  range?: "THISANDFUTURE";
  rrule?: string;
  rdates: CalendarTime[];
  periods?: { start: CalendarTime; end?: CalendarTime; duration?: string }[];
  exdates: CalendarTime[];
  status?: string;
  sequence?: number;
  alarms: number;
  recurrences: number;
  unknownProperties: string[];
  extensionProperties: string[];
  timezoneRefs: string[];
  component: RawComponent;
}

export interface SemanticCalendar {
  version?: string;
  prodid?: string;
  method?: string;
  timezones: TimezoneInfo[];
  events: SemanticEvent[];
  counts: Record<string, number>;
  unknownComponents: string[];
}

export const UNDERSTOOD_PROPERTIES = new Set([
  "VERSION", "PRODID", "CALSCALE", "METHOD",
  "UID", "DTSTAMP", "DTSTART", "DTEND", "DURATION", "SUMMARY", "DESCRIPTION", "LOCATION",
  "RECURRENCE-ID", "RRULE", "RDATE", "EXDATE", "SEQUENCE", "STATUS",
  "ATTENDEE", "ORGANIZER", "CREATED", "LAST-MODIFIED", "CLASS", "TRANSP", "CATEGORIES",
  "URL", "GEO", "PRIORITY", "PERCENT-COMPLETE", "COMPLETED", "DUE", "FREEBUSY", "TRIGGER",
  "ACTION", "REPEAT", "ATTACH", "RELATED-TO", "RESOURCES", "COMMENT", "CONTACT",
  "REQUEST-STATUS", "TZID", "TZNAME", "TZOFFSETFROM", "TZOFFSETTO", "TZURL",
  "VTIMEZONE", "STANDARD", "DAYLIGHT", "VALARM", "VEVENT", "VTODO", "VJOURNAL", "VFREEBUSY",
]);

export const UNDERSTOOD_COMPONENTS = new Set([
  "VCALENDAR", "VEVENT", "VTODO", "VJOURNAL", "VFREEBUSY", "VTIMEZONE", "STANDARD", "DAYLIGHT", "VALARM",
]);

export const CORE_VEVENT_PROPERTIES = new Set([
  "UID", "DTSTAMP", "DTSTART", "DTEND", "DURATION", "SUMMARY", "DESCRIPTION", "LOCATION",
  "RECURRENCE-ID", "RRULE", "RDATE", "EXDATE", "SEQUENCE", "STATUS", "ATTENDEE", "ORGANIZER",
  "CREATED", "LAST-MODIFIED", "CLASS", "TRANSP", "CATEGORIES", "URL", "GEO", "PRIORITY",
  "ATTACH", "RELATED-TO", "RESOURCES", "COMMENT", "CONTACT", "REQUEST-STATUS",
]);

export interface ExpandedInstance {
  recurrenceId: string;
  start: CalendarTime;
  end?: CalendarTime;
  status?: string;
  source: "series" | "override" | "rdate";
  cancelled: boolean;
  overridePath?: string;
}

export interface ExpansionResult {
  expandable: boolean;
  reason?: string;
  instances: ExpandedInstance[];
  truncated: boolean;
  total: number;
}
