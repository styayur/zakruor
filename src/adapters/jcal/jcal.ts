import { diag, type Diagnostic } from "../../diagnostics/diagnostics.js";
import type { RawComponent, RawParam, RawProperty } from "../../document/raw.js";

export type JCalValue = string | number | boolean | (string | number)[];

export type JCalProperty = [string, Record<string, string[]>, string, JCalValue];

export type JCalComponent = [string, JCalProperty[], ...JCalComponent[]];

const TEXT_NAMES = new Set([
  "SUMMARY", "DESCRIPTION", "LOCATION", "COMMENT", "CONTACT", "RELATED-TO", "RESOURCES",
  "TZNAME", "TZID", "METHOD", "PRODID", "VERSION", "CALSCALE", "CLASS", "TRANSP",
  "CATEGORIES", "STATUS", "ACTION", "REQUEST-STATUS", "BUSYTYPE", "UID",
]);

const DATE_NAMES = new Set(["DTSTART", "DTEND", "DUE", "RECURRENCE-ID", "EXDATE", "RDATE", "COMPLETED", "CREATED", "LAST-MODIFIED", "DTSTAMP", "ACKNOWLEDGED"]);
const DURATION_NAMES = new Set(["DURATION", "TRIGGER", "REFRESH-INTERVAL"]);
const INTEGER_NAMES = new Set(["SEQUENCE", "PRIORITY", "REPEAT", "PERCENT-COMPLETE", "ORDER"]);
const URI_NAMES = new Set(["URL", "TZURL", "SOURCE", "ATTACH", "IMAGE", "CONFERENCE"]);
const CAL_ADDRESS_NAMES = new Set(["ATTENDEE", "ORGANIZER"]);
const UTC_OFFSET_NAMES = new Set(["TZOFFSETFROM", "TZOFFSETTO"]);
const FLOAT_NAMES = new Set(["GEO"]);

const VALUE_TYPE_MAP: Record<string, string> = {
  DATE: "date",
  "DATE-TIME": "date-time",
  DURATION: "duration",
  PERIOD: "period",
  RECUR: "recur",
  TEXT: "text",
  BINARY: "binary",
  BOOLEAN: "boolean",
  "CAL-ADDRESS": "cal-address",
  FLOAT: "float",
  INTEGER: "integer",
  TIME: "time",
  URI: "uri",
  "UTC-OFFSET": "utc-offset",
  UNKNOWN: "unknown",
};

const SUPPORTED_TYPES = new Set(Object.values(VALUE_TYPE_MAP));

export function jcalPropertyType(property: RawProperty): string {
  const valueParam = property.params.find((param) => param.name === "VALUE")?.values[0]?.value?.toUpperCase();
  if (valueParam && VALUE_TYPE_MAP[valueParam]) return VALUE_TYPE_MAP[valueParam]!;
  const name = property.name;
  if (name.startsWith("X-")) return "unknown";
  if (DATE_NAMES.has(name)) {
    const tokens = property.value.split(",");
    return tokens.every((token) => /^\d{8}$/.test(token.trim())) ? "date" : "date-time";
  }
  if (name === "RRULE" || name === "EXRULE") return "recur";
  if (name === "FREEBUSY") return "period";
  if (DURATION_NAMES.has(name)) return "duration";
  if (INTEGER_NAMES.has(name)) return "integer";
  if (FLOAT_NAMES.has(name)) return "float";
  if (URI_NAMES.has(name)) return "uri";
  if (CAL_ADDRESS_NAMES.has(name)) return "cal-address";
  if (UTC_OFFSET_NAMES.has(name)) return "utc-offset";
  if (TEXT_NAMES.has(name)) return "text";
  return "unknown";
}

function icsDateToJcal(value: string): string {
  if (/^\d{8}$/.test(value)) return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`;
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(value);
  if (!match) return value;
  const seconds = match[6] ?? "00";
  return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${seconds}${match[7] ?? ""}`;
}

function icsTimeToJcal(value: string): string {
  const match = /^(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(value);
  if (!match) return value;
  return `${match[1]}:${match[2]}:${match[3] ?? "00"}${match[4] ?? ""}`;
}

function icsOffsetToJcal(value: string): string {
  const match = /^([+-])(\d{2})(\d{2})$/.exec(value.trim());
  if (!match) return value;
  return `${match[1]}${match[2]}:${match[3]}`;
}

export function convertValueToJcal(type: string, rawValue: string): JCalValue {
  if (type === "date" || type === "date-time") {
    const tokens = rawValue.split(",");
    const converted = tokens.map((token) => icsDateToJcal(token.trim()));
    return converted.length === 1 ? converted[0]! : converted;
  }
  if (type === "integer") {
    const tokens = rawValue.split(",").map((token) => Number(token.trim()));
    return tokens.length === 1 ? tokens[0]! : tokens;
  }
  if (type === "float") {
    const tokens = rawValue.split(",").map((token) => Number(token.trim()));
    return tokens.length === 1 ? tokens[0]! : tokens;
  }
  if (type === "boolean") {
    return rawValue.trim().toUpperCase() === "TRUE";
  }
  if (type === "utc-offset") {
    return icsOffsetToJcal(rawValue);
  }
  if (type === "time") {
    return icsTimeToJcal(rawValue);
  }
  if (type === "recur" || type === "duration" || type === "period" || type === "binary") {
    return rawValue.toUpperCase() === rawValue ? rawValue : rawValue;
  }
  return rawValue;
}

function paramsToJcal(params: RawParam[]): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const param of params) {
    const key = param.name.toLowerCase();
    const values = result[key] ?? [];
    values.push(...param.values.map((value) => value.value));
    result[key] = values;
  }
  return result;
}

export function componentToJcal(component: RawComponent): JCalComponent {
  const properties: JCalProperty[] = component.properties.map((property) => [
    property.name.toLowerCase(),
    paramsToJcal(property.params),
    jcalPropertyType(property),
    convertValueToJcal(jcalPropertyType(property), property.value),
  ]);
  const children = component.components.map(componentToJcal);
  return [component.name.toLowerCase(), properties, ...children];
}

export function rawToJcal(components: readonly RawComponent[]): JCalComponent[] {
  return components.map(componentToJcal);
}

export interface JcalParseResult {
  components: JCalComponent[] | null;
  diagnostics: Diagnostic[];
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function validateComponent(value: unknown, path: string, diagnostics: Diagnostic[], depth: number): JCalComponent | null {
  if (depth > 64) {
    diagnostics.push(diag("JCAL_DEPTH_LIMIT", "error", `jCal nesting exceeds 64 at ${path}.`));
    return null;
  }
  if (!Array.isArray(value) || value.length < 2) {
    diagnostics.push(diag("JCAL_INVALID_COMPONENT", "error", `Expected a component array at ${path}.`));
    return null;
  }
  const [name, properties, ...children] = value;
  if (typeof name !== "string" || !/^[a-z0-9-]+$/.test(name)) {
    diagnostics.push(diag("JCAL_INVALID_COMPONENT_NAME", "error", `Invalid jCal component name at ${path}.`));
    return null;
  }
  if (!Array.isArray(properties)) {
    diagnostics.push(diag("JCAL_INVALID_PROPERTIES", "error", `Component ${name} at ${path} has no property array.`));
    return null;
  }
  const parsedProperties: JCalProperty[] = [];
  for (const [index, entry] of properties.entries()) {
    if (!Array.isArray(entry) || entry.length !== 4) {
      diagnostics.push(diag("JCAL_INVALID_PROPERTY", "error", `Invalid property at ${path}/${name}[${index}].`));
      return null;
    }
    const [propName, params, type, propValue] = entry as [unknown, unknown, unknown, unknown];
    if (typeof propName !== "string" || !/^[a-z0-9-]+$/.test(propName)) {
      diagnostics.push(diag("JCAL_INVALID_PROPERTY_NAME", "error", `Invalid property name at ${path}/${name}[${index}].`));
      return null;
    }
    if (typeof params !== "object" || params === null) {
      diagnostics.push(diag("JCAL_INVALID_PARAMS", "error", `Invalid parameter object at ${path}/${name}.${propName}.`));
      return null;
    }
    for (const [key, paramValue] of Object.entries(params as Record<string, unknown>)) {
      if (!/^[a-z0-9-]+$/.test(key) || !isStringArray(paramValue)) {
        diagnostics.push(diag("JCAL_INVALID_PARAMS", "error", `Invalid parameter "${key}" at ${path}/${name}.${propName}.`));
        return null;
      }
    }
    if (typeof type !== "string" || !SUPPORTED_TYPES.has(type)) {
      diagnostics.push(diag("JCAL_UNKNOWN_TYPE", "error", `Unsupported jCal value type "${String(type)}" at ${path}/${name}.${propName}.`, {
        sourcePath: `${path}/${name}.${propName}`,
      }));
      return null;
    }
    if (typeof propValue !== "string" && typeof propValue !== "number" && typeof propValue !== "boolean" && !Array.isArray(propValue)) {
      diagnostics.push(diag("JCAL_INVALID_VALUE", "error", `Invalid property value at ${path}/${name}.${propName}.`));
      return null;
    }
    parsedProperties.push([propName, params as Record<string, string[]>, type, propValue as JCalValue]);
  }
  const parsedChildren: JCalComponent[] = [];
  for (const [index, child] of children.entries()) {
    const parsed = validateComponent(child, `${path}/${name}[${index}]`, diagnostics, depth + 1);
    if (!parsed) return null;
    parsedChildren.push(parsed);
  }
  return [name, parsedProperties, ...parsedChildren];
}

export function parseJcal(input: string): JcalParseResult {
  const diagnostics: Diagnostic[] = [];
  let data: unknown;
  try {
    data = JSON.parse(input);
  } catch (error) {
    diagnostics.push(diag("JCAL_INVALID_JSON", "error", `Input is not valid JSON: ${(error as Error).message}`));
    return { components: null, diagnostics };
  }
  if (!Array.isArray(data)) {
    diagnostics.push(diag("JCAL_NOT_ARRAY", "error", "jCal documents must be a JSON array of components."));
    return { components: null, diagnostics };
  }
  const components: JCalComponent[] = [];
  for (const [index, entry] of data.entries()) {
    const parsed = validateComponent(entry, `[${index}]`, diagnostics, 0);
    if (!parsed) return { components: null, diagnostics };
    components.push(parsed);
  }
  return { components, diagnostics };
}

function jcalDateToIcs(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.replace(/-/g, "");
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(Z)?$/.exec(value);
  if (!match) return value;
  return `${match[1]}${match[2]}${match[3]}T${match[4]}${match[5]}${match[6]}${match[7] ?? ""}`;
}

function jcalTimeToIcs(value: string): string {
  const match = /^(\d{2}):(\d{2}):(\d{2})(Z)?$/.exec(value);
  if (!match) return value;
  return `${match[1]}${match[2]}${match[3]}${match[4] ?? ""}`;
}

function jcalOffsetToIcs(value: string): string {
  const match = /^([+-])(\d{2}):(\d{2})$/.exec(value);
  if (!match) return value;
  return `${match[1]}${match[2]}${match[3]}`;
}

export function convertValueFromJcal(type: string, value: JCalValue, path: string, diagnostics: Diagnostic[]): string | null {
  const stringifyScalar = (entry: unknown): string | null => {
    if (typeof entry === "string") return type === "date" || type === "date-time" ? jcalDateToIcs(entry) : type === "time" ? jcalTimeToIcs(entry) : type === "utc-offset" ? jcalOffsetToIcs(entry) : entry;
    if (typeof entry === "number") return String(entry);
    if (typeof entry === "boolean") return entry ? "TRUE" : "FALSE";
    return null;
  };
  if (Array.isArray(value)) {
    const pieces: string[] = [];
    for (const entry of value) {
      if (entry === null || typeof entry === "object") {
        diagnostics.push(diag("JCAL_INVALID_VALUE", "error", `Invalid array entry at ${path}.`));
        return null;
      }
      const piece = stringifyScalar(entry);
      if (piece === null) {
        diagnostics.push(diag("JCAL_INVALID_VALUE", "error", `Unsupported value at ${path}.`));
        return null;
      }
      pieces.push(piece);
    }
    return pieces.join(",");
  }
  const piece = stringifyScalar(value);
  if (piece === null) {
    diagnostics.push(diag("JCAL_INVALID_VALUE", "error", `Unsupported value at ${path}.`));
    return null;
  }
  return piece;
}

function escapeParamValue(value: string): string | null {
  if (/[\r\n"]/.test(value)) return null;
  if (/[;:,]/.test(value) || value.startsWith(" ") || value.endsWith(" ")) {
    return `"${value}"`;
  }
  return value;
}

function serializeProperty(property: JCalProperty, path: string, diagnostics: Diagnostic[]): string | null {
  const [name, params, type, value] = property;
  const valueText = convertValueFromJcal(type, value, `${path}.${name}`, diagnostics);
  if (valueText === null) return null;
  let line = name.toUpperCase();
  for (const [paramName, paramValues] of Object.entries(params)) {
    if (!isStringArray(paramValues) || paramValues.length === 0) {
      diagnostics.push(diag("JCAL_INVALID_PARAMS", "error", `Invalid parameter "${paramName}" at ${path}.${name}.`));
      return null;
    }
    const escaped = paramValues.map((entry) => escapeParamValue(entry));
    if (escaped.some((entry) => entry === null)) {
      diagnostics.push(diag("JCAL_UNREPRESENTABLE_PARAM", "error", `Parameter "${paramName}" at ${path}.${name} contains characters that iCalendar cannot represent.`));
      return null;
    }
    line += `;${paramName.toUpperCase()}=${escaped.join(",")}`;
  }
  return `${line}:${valueText}`;
}

export function foldLine(line: string): string[] {
  const encoder = new TextEncoder();
  if (encoder.encode(line).byteLength <= 75) return [line];
  const folds: string[] = [];
  let current = "";
  let currentBytes = 0;
  let limit = 75;
  for (const char of line) {
    const bytes = encoder.encode(char).byteLength;
    if (currentBytes + bytes > limit) {
      folds.push(current);
      current = char;
      currentBytes = bytes;
      limit = 74;
    } else {
      current += char;
      currentBytes += bytes;
    }
  }
  folds.push(current);
  return folds.map((fold, index) => (index === 0 ? fold : ` ${fold}`));
}

export function componentToIcs(component: JCalComponent, depth: number, diagnostics: Diagnostic[]): string[] | null {
  const [name, properties, ...children] = component;
  const upperName = name.toUpperCase();
  const path = `${'  '.repeat(depth)}${upperName}`;
  const lines: string[] = [];
  for (const property of properties) {
    const serialized = serializeProperty(property, path, diagnostics);
    if (serialized === null) return null;
    lines.push(...foldLine(serialized));
  }
  for (const child of children) {
    const childLines = componentToIcs(child, depth + 1, diagnostics);
    if (!childLines) return null;
    lines.push(...childLines);
  }
  return [...foldLine(`BEGIN:${upperName}`), ...lines, ...foldLine(`END:${upperName}`)];
}

export function jcalToIcs(components: readonly JCalComponent[]): { text: string; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const lines: string[] = [];
  for (const component of components) {
    const componentLines = componentToIcs(component, 0, diagnostics);
    if (!componentLines) return { text: "", diagnostics };
    lines.push(...componentLines);
  }
  return { text: lines.join("\r\n") + "\r\n", diagnostics };
}
