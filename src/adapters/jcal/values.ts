import { parseDuration, parseTime, parseUtcOffset } from "../../domain/time.js";
import { parseRruleParts } from "../../domain/rrule.js";
import { decodeTextValue, encodeTextValue } from "../../document/raw.js";

export type JCalRule = Record<string, string | number | string[] | number[]>;
export type JCalValue = string | number | boolean | [number, number] | [string, string, string?] | JCalRule;

export class JCalError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export function check(condition: unknown, message: string, code = "JCAL_INVALID_VALUE"): asserts condition {
  if (!condition) throw new JCalError(code, message);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function safeText(value: unknown): value is string {
  return typeof value === "string" && !/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F\uD800-\uDFFF]/u.test(value);
}

export function decodeBase64(value: string): string {
  check(value.length % 4 === 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(value), "Expected a base64 string.");
  const binary = atob(value);
  check(btoa(binary) === value, "Invalid base64 padding bits.");
  return binary;
}

// Decimal text is compared before and after JS number conversion so rounding cannot go unnoticed.
function decimal(source: string): string {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?(?:[Ee]([+-]?\d+))?$/.exec(source);
  check(match && source.length <= 512, "Invalid number.");
  const [, sign, whole, fraction = "", exponent = "0"] = match;
  const point = whole!.length + Number(exponent);
  check(Math.abs(point) <= 1024, "Exponent is out of range.");
  const digits = whole + fraction;
  const int = (point < 1 ? "0" : digits.slice(0, point).padEnd(point, "0")).replace(/^0+(?=\d)/, "");
  const frac = ("0".repeat(Math.max(0, -point)) + digits.slice(Math.max(0, point))).replace(/0+$/, "");
  return (sign === "-" && (int !== "0" || frac) ? "-" : "") + int + (frac ? "." + frac : "");
}

export function readNumber(source: string): number {
  const value = Number(source);
  check(Number.isFinite(value) && decimal(String(value)) === decimal(source), "Number cannot be represented without rounding.");
  return value;
}

function float(source: string): number {
  check(/^[+-]?\d+(?:\.\d+)?$/.test(source), "Expected an iCalendar FLOAT.");
  return readNumber(source);
}

function integer(source: string): number {
  check(/^[+-]?\d+$/.test(source), "Expected an iCalendar INTEGER.");
  return readNumber(source);
}

function formatExtended(type: string, value: string): string {
  if (type === "date") return value.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
  if (type === "date-time") {
    return value.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/, "$1-$2-$3T$4:$5:$6$7");
  }
  if (type === "time") return value.replace(/^(\d{2})(\d{2})(\d{2})(Z?)$/, "$1:$2:$3$4");
  return value.replace(/^([+-]\d{2})(\d{2})(\d{2})?$/, (_, h, m, s) => h + ":" + m + (s ? ":" + s : ""));
}

function extended(type: string, value: string): string {
  check(!value.includes(":") && (type === "utc-offset" || !value.includes("-")), "Expected basic iCalendar date or time.");
  return formatExtended(type, value.toUpperCase());
}

function basic(type: string, value: string): string {
  const result = type === "utc-offset" ? value.replaceAll(":", "") : value.replace(/[-:]/g, "");
  check(formatExtended(type, result) === value, "Expected complete extended date or time.");
  if (type === "utc-offset") {
    check(parseUtcOffset(result) !== undefined, "Invalid UTC offset.");
  } else if (type === "time") {
    check(/^\d{6}Z?$/.test(result) && parseTime("20000101T" + result).ok, "Invalid TIME.");
  } else {
    const pattern = type === "date" ? /^\d{8}$/ : /^\d{8}T\d{6}Z?$/;
    check(pattern.test(result) && parseTime(result).ok, "Invalid DATE or DATE-TIME.");
  }
  return result;
}

const NUMERIC_PARTS = new Set(["bysecond", "byminute", "byhour", "bymonthday", "byyearday", "byweekno", "bymonth", "bysetpos"]);

function readRule(source: string): JCalRule {
  check(parseRruleParts(source), "Invalid recurrence rule.");
  const result: JCalRule = Object.create(null);
  for (const part of source.split(";")) {
    const at = part.indexOf("=");
    const key = part.slice(0, at).toLowerCase();
    const value = part.slice(at + 1);
    check(at > 0 && !Object.hasOwn(result, key), "Missing or duplicate recurrence rule part.");
    if (key === "until") result[key] = extended(value.length === 8 ? "date" : "date-time", value);
    else if (key === "count" || key === "interval") {
      check(/^\d+$/.test(value), "Expected an unsigned COUNT or INTERVAL.");
      result[key] = integer(value);
    } else if (NUMERIC_PARTS.has(key) || key === "byday") {
      const parts = value.split(",");
      const list = key === "byday" ? parts : parts.map(integer);
      result[key] = list.length === 1 ? list[0]! : list;
    } else result[key] = value;
  }
  return result;
}

function writeRule(rule: unknown): string {
  check(isObject(rule) && typeof rule.freq === "string", "Expected a RECUR object with FREQ.");
  const parts: string[] = [];
  for (const name of ["freq", ...Object.keys(rule).filter((key) => key !== "freq")]) {
    const value = rule[name];
    let raw: string;
    if (name === "freq" || name === "wkst") {
      check(typeof value === "string" && /^[a-z]+$/i.test(value), "Expected a recurrence token.");
      raw = value;
    } else if (name === "until") {
      check(typeof value === "string", "Expected an UNTIL date.");
      raw = basic(value.length === 10 ? "date" : "date-time", value);
    } else if (name === "count" || name === "interval") {
      check(typeof value === "number" && Number.isSafeInteger(value) && value > 0, "Invalid COUNT or INTERVAL.");
      raw = String(value);
    } else {
      const list = Array.isArray(value) ? value : [value];
      check(list.length, "Empty recurrence part.");
      if (name === "byday") {
        check(list.every((s) => typeof s === "string" && /^(?:[+-]?\d{1,2})?(?:MO|TU|WE|TH|FR|SA|SU)$/i.test(s)), "Invalid BYDAY.");
      } else {
        check(NUMERIC_PARTS.has(name) && list.every(Number.isSafeInteger), "Unsupported or invalid recurrence part.");
      }
      raw = list.join(",");
    }
    parts.push(name.toUpperCase() + "=" + raw);
  }
  const result = parts.join(";");
  check(parseRruleParts(result), "Invalid recurrence rule.");
  return result;
}

export function splitEscaped(source: string, separator: string): string[] {
  const result: string[] = [];
  let start = 0;
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\\") i++;
    else if (source[i] === separator) {
      result.push(source.slice(start, i));
      start = i + 1;
    }
  }
  result.push(source.slice(start));
  return result;
}

export function readValue(name: string, type: string, raw: string): JCalValue {
  if (name === "geo") {
    const pair = raw.split(";");
    check(pair.length === 2, "Expected a latitude and a longitude.");
    return [float(pair[0]!), float(pair[1]!)];
  }
  if (name === "request-status") {
    const parts = splitEscaped(raw, ";").map(decodeTextValue);
    check(parts.length === 2 || parts.length === 3, "Invalid REQUEST-STATUS.");
    return parts as [string, string, string?];
  }
  switch (type) {
    case "text": return decodeTextValue(raw);
    case "date": case "time": case "date-time": case "utc-offset": return extended(type, raw);
    case "integer": return integer(raw);
    case "float": return float(raw);
    case "boolean":
      check(/^(TRUE|FALSE)$/i.test(raw), "Invalid BOOLEAN.");
      return raw.toUpperCase() === "TRUE";
    case "recur": return readRule(raw);
    case "period": {
      const parts = raw.split("/");
      check(parts.length === 2, "Invalid PERIOD.");
      const end = parts[1]!;
      return [extended("date-time", parts[0]!), /^[+]?P/.test(end) ? end : extended("date-time", end)];
    }
    default: return raw;
  }
}

export function writeValue(name: string, type: string, value: unknown, zoned: boolean): string {
  if (name === "geo") {
    check(type === "float" && Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) &&
      Math.abs(value[0]) <= 90 && Math.abs(value[1]!) <= 180, "Expected a valid GEO coordinate pair.");
    return value.map((coordinate) => decimal(String(coordinate))).join(";");
  }
  if (name === "request-status") {
    check(type === "text" && Array.isArray(value) && (value.length === 2 || value.length === 3) &&
      value.every(safeText) && /^\d+(?:\.\d+){1,2}$/.test(value[0]!), "Invalid REQUEST-STATUS fields.");
    return value.map(encodeTextValue).join(";");
  }
  switch (type) {
    case "text":
      check(safeText(value), "Invalid TEXT string.");
      return encodeTextValue(value);
    case "float":
      check(typeof value === "number" && Number.isFinite(value), "Expected a numeric FLOAT.");
      return decimal(String(value));
    case "integer":
      check(typeof value === "number" && Number.isInteger(value) && value >= -2147483648 && value <= 2147483647, "Invalid INTEGER.");
      return String(value);
    case "boolean":
      check(typeof value === "boolean", "Expected a BOOLEAN.");
      return value ? "TRUE" : "FALSE";
    case "recur": return writeRule(value);
    case "period": {
      check(Array.isArray(value) && value.length === 2 && value.every(safeText), "Expected a PERIOD pair.");
      const start = basic("date-time", value[0]!);
      check(!(zoned && start.endsWith("Z")), "UTC period cannot use TZID.");
      if (/^\+?P/.test(value[1]!)) {
        const duration = parseDuration(value[1]!);
        check(duration.ok && (duration.seconds ?? 0) > 0, "Expected a positive PERIOD duration.");
        return start + "/" + value[1];
      }
      const end = basic("date-time", value[1]!);
      check(start.endsWith("Z") === end.endsWith("Z") && start < end, "Invalid PERIOD endpoints.");
      return start + "/" + end;
    }
  }
  check(safeText(value) && !/[\r\n]/.test(value), "Expected one line of value text.");
  switch (type) {
    case "unknown": return value;
    case "binary": decodeBase64(value); return value;
    case "uri": case "cal-address":
      check(/^[a-z][a-z0-9+.-]*:[^\s<>"{}|\\^\x60]*$/i.test(value) && !/%(?![0-9a-f]{2})/i.test(value), "Invalid URI.");
      return value;
    case "duration":
      check(parseDuration(value).ok, "Invalid DURATION.");
      return value;
    case "date": case "date-time": case "time": case "utc-offset":
      check(!zoned || ((type === "date-time" || type === "time") && !value.endsWith("Z")), "TZID requires a local value.");
      return basic(type, value);
    default: throw new JCalError("JCAL_UNKNOWN_TYPE", "Unsupported jCal value type.");
  }
}
