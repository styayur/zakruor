import { decodeParameter, type RawProperty } from "../../document/raw.js";
import { check, decodeBase64, isObject, JCalError, readValue, safeText, splitEscaped, writeValue, type JCalValue } from "./values.js";

export type Parameters = Record<string, string | string[]>;
export type JCalProperty = [string, Parameters, string, JCalValue, ...JCalValue[]];

const DEFAULT_TYPES = new Map<string, string>();
for (const [type, names] of Object.entries({
  text: [
    "action", "busytype", "calscale", "categories", "class", "color", "comment", "contact", "description", "location",
    "method", "name", "prodid", "related-to", "request-status", "resources", "status", "summary", "transp", "tzid", "tzname",
    "uid", "version",
  ],
  "date-time": [
    "acknowledged", "completed", "created", "dtend", "dtstamp", "dtstart", "due", "exdate", "last-modified", "rdate", "recurrence-id",
  ],
  "cal-address": ["attendee", "organizer"],
  duration: ["duration", "refresh-interval", "trigger"],
  float: ["geo"],
  integer: ["order", "percent-complete", "priority", "repeat", "sequence"],
  period: ["freebusy"],
  recur: ["exrule", "rrule"],
  uri: ["attach", "conference", "image", "source", "tzurl", "url"],
  "utc-offset": ["tzoffsetfrom", "tzoffsetto"],
})) {
  for (const name of names) DEFAULT_TYPES.set(name, type);
}

const ALTERNATES = new Map<string, string[]>([
  ["dtstart", ["date"]], ["dtend", ["date"]], ["due", ["date"]], ["exdate", ["date"]],
  ["recurrence-id", ["date"]], ["rdate", ["date", "period"]], ["trigger", ["date-time"]],
  ["attach", ["binary"]], ["image", ["binary"]],
]);
const MULTIPLE = new Set(["categories", "resources", "exdate", "rdate", "freebusy"]);
const MULTIPLE_PARAMS = new Set(["delegated-from", "delegated-to", "member", "feature", "display"]);
const SINGLE_PARAMS = new Set([
  "altrep", "cn", "cutype", "dir", "encoding", "fbtype", "fmttype", "language", "partstat",
  "range", "related", "reltype", "role", "rsvp", "sent-by", "tzid",
]);

export function validName(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9-]+$/.test(value);
}

function encodeParameter(value: string): string {
  check(safeText(value), "Unrepresentable parameter text.", "JCAL_UNREPRESENTABLE_PARAM");
  const encoded = value.replace(/\^/g, "^^").replace(/"/g, "^'").replace(/\r\n?|\n/g, "^n");
  return /[,:;]|^\s|\s$/.test(encoded) ? '"' + encoded + '"' : encoded;
}

function renderParams(params: Record<string, unknown>, type: string): string {
  let result = "";
  for (const [key, value] of Object.entries(params)) {
    check(validName(key) && key !== "value", "Use a lowercase parameter name and specify VALUE in the type field.", "JCAL_INVALID_PARAMS");
    const items = Array.isArray(value) ? value : [value];
    check(items.length && items.every((item) => typeof item === "string") && (items.length === 1 || !SINGLE_PARAMS.has(key)),
      "Invalid parameter cardinality or type.", "JCAL_INVALID_PARAMS");
    if (key === "encoding") {
      check(items[0]!.toUpperCase() === (type === "binary" ? "BASE64" : "8BIT"), "Invalid encoding for value type.");
    }
    if (key === "tzid") {
      check(items[0]!.length && ["time", "date-time", "period"].includes(type), "Invalid TZID for value type.");
    }
    result += ";" + key.toUpperCase() + "=" + items.map(encodeParameter).join(",");
  }
  if (type === "binary" && !Object.hasOwn(params, "encoding")) result += ";ENCODING=BASE64";
  return result;
}

export function serializeProperty(entry: unknown): string {
  check(Array.isArray(entry) && entry.length >= 4, "Expected one or more jCal values.", "JCAL_INVALID_PROPERTY");
  const [name, params, type, ...values] = entry;
  check(validName(name) && name !== "begin" && name !== "end", "Invalid property name.", "JCAL_INVALID_PROPERTY_NAME");
  check(validName(type), "Invalid value type.", "JCAL_UNKNOWN_TYPE");
  check(isObject(params), "Expected a parameter object.", "JCAL_INVALID_PARAMS");
  const defaultType = DEFAULT_TYPES.get(name);
  check(!defaultType || type === defaultType || ALTERNATES.get(name)?.includes(type), "Invalid value type for this property.");
  check(values.length === 1 || MULTIPLE.has(name), "Multiple values are unsupported for this property.");
  const prefix = name.toUpperCase() + renderParams(params, type);
  const explicit = type !== "unknown" && type !== defaultType ? ";VALUE=" + type.toUpperCase() : "";
  const zoned = Object.hasOwn(params, "tzid");
  const body = values.map((value) => writeValue(name, type, value, zoned)).join(",");
  return prefix + explicit + ":" + body;
}

export function propertyToJcal(property: RawProperty): JCalProperty {
  const name = property.name.toLowerCase();
  const params: Parameters = Object.create(null);
  const seen = new Set<string>();
  let type = DEFAULT_TYPES.get(name) ?? "unknown";
  for (const param of property.params) {
    const key = param.name.toLowerCase();
    check(!seen.has(key) && param.values.length, "Duplicate or missing parameter.", "JCAL_INVALID_PARAMS");
    seen.add(key);
    const values = param.values.map(({ value }) => decodeParameter(value));
    if (key === "value") {
      type = values[0]!.toLowerCase();
      check(values.length === 1 && type !== "unknown", "VALUE=UNKNOWN is reserved for jCal.");
    } else {
      params[key] = values.length > 1 || MULTIPLE_PARAMS.has(key) ? values : values[0]!;
    }
  }
  let raw = property.value;
  const base64 = typeof params.encoding === "string" && params.encoding.toUpperCase() === "BASE64";
  if (type === "binary") {
    check(base64, "iCalendar BINARY requires ENCODING=BASE64.");
  } else if (base64) {
    const bytes = Uint8Array.from(decodeBase64(raw), (c) => c.charCodeAt(0));
    try {
      raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      throw new JCalError("JCAL_INVALID_VALUE", "Base64 content is not valid UTF-8.");
    }
    delete params.encoding;
  }
  const parts = MULTIPLE.has(name) ? splitEscaped(raw, ",") : [raw];
  const values = parts.map((part) => readValue(name, type, part));
  const result: JCalProperty = [name, params, type, values[0]!, ...values.slice(1)];
  serializeProperty(result);
  return result;
}
