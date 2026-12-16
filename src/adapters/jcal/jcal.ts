import { diag, type Diagnostic } from "../../diagnostics/diagnostics.js";
import { DEFAULT_LIMITS, type RawComponent, type RawParseOptions } from "../../document/raw.js";
import { readJson } from "./json.js";
import { propertyToJcal, serializeProperty, validName, type JCalProperty } from "./properties.js";
import { check, isObject, JCalError } from "./values.js";

export { propertyToJcal, type JCalProperty } from "./properties.js";
export type { JCalValue } from "./values.js";

export type JCalComponent = [string, JCalProperty[], JCalComponent[]];

export interface JcalParseResult {
  components: JCalComponent[] | null;
  diagnostics: Diagnostic[];
}

function errorDiagnostic(error: unknown, sourcePath: string): Diagnostic {
  const failure = error instanceof JCalError ? error : new JCalError("JCAL_INVALID_JSON", "Invalid JSON input.");
  return diag(failure.code, "error", failure.message, { sourcePath, status: "BLOCKED" });
}

export function rawToJcal(components: readonly RawComponent[], diagnostics: Diagnostic[] = []): JCalComponent[] {
  let failed = false;
  function visit(component: RawComponent): JCalComponent {
    const properties: JCalProperty[] = [];
    for (const property of component.properties) {
      try {
        properties.push(propertyToJcal(property));
      } catch (error) {
        diagnostics.push(errorDiagnostic(error, "line:" + property.line));
        failed = true;
      }
    }
    return [component.name.toLowerCase(), properties, component.components.map(visit)];
  }
  const results = components.map(visit);
  return failed ? [] : results;
}

const encoder = new TextEncoder();

export function foldLine(line: string): string[] {
  if (encoder.encode(line).length <= 75) return [line];
  const result: string[] = [];
  let text = "";
  let size = 0;
  for (const char of line) {
    const point = char.codePointAt(0)!;
    const bytes = point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4;
    if (size + bytes > 75) {
      result.push(text);
      text = " ";
      size = 1;
    }
    text += char;
    size += bytes;
  }
  result.push(text);
  return result;
}

function legacyDiagnostics(root: unknown[], diagnostics: Diagnostic[]): void {
  diagnostics.push(diag("JCAL_LEGACY_SHAPE", "error",
    "Legacy jCal with inline children cannot be upgraded safely. Convert the original ICS again.", { status: "BLOCKED" }));
  const pending = [root];
  while (pending.length) {
    const item = pending.pop()!;
    if (!Array.isArray(item[1])) continue;
    for (const property of item[1]) {
      if (!Array.isArray(property) || !isObject(property[1])) continue;
      for (const values of Object.values(property[1])) {
        if ([values].flat().some((v) => typeof v === "string" && /[\r\n"]/.test(v))) {
          diagnostics.push(diag("JCAL_UNREPRESENTABLE_PARAM", "error",
            "Legacy quoting is ambiguous. Rebuild the parameter from the source using RFC 6868.", { status: "BLOCKED" }));
          return;
        }
      }
    }
    for (const child of item.slice(2)) if (Array.isArray(child)) pending.push(child);
  }
}

function processComponents(
  components: readonly unknown[],
  options: RawParseOptions,
  diagnostics: Diagnostic[],
  output?: string[],
): components is JCalComponent[] {
  const limits = { ...DEFAULT_LIMITS, ...options };
  let count = 0;
  let properties = 0;
  let path = "$";
  function line(text: string): void {
    check(encoder.encode(text).length <= limits.maxLineBytes, "Content line exceeds limit.", "LINE_LIMIT");
    if (output) for (const part of foldLine(text)) output.push(part);
  }
  function visit(entry: unknown, location: string, depth: number): void {
    path = location;
    check(depth <= limits.maxDepth && depth <= 64, "Component nesting exceeds limit.", "JCAL_DEPTH_LIMIT");
    check(++count <= limits.maxComponents, "Component limit exceeded.", "COMPONENT_LIMIT");
    check(Array.isArray(entry), "Expected a component.", "JCAL_INVALID_COMPONENT");
    const [name, fields, children] = entry;
    check(validName(name) && (depth === 1 ? name === "vcalendar" : name !== "vcalendar"),
      "Expected a lowercase component with VCALENDAR at the root.", "JCAL_INVALID_COMPONENT_NAME");
    if (entry.length === 2 || (Array.isArray(children) && typeof children[0] === "string")) {
      legacyDiagnostics(entry, diagnostics);
    }
    check(entry.length === 3 && Array.isArray(fields) && Array.isArray(children),
      "Expected exactly three component fields.", "JCAL_INVALID_COMPONENT");
    line("BEGIN:" + name.toUpperCase());
    for (const [index, field] of fields.entries()) {
      path = location + "[1][" + index + "]";
      check(++properties <= limits.maxProperties, "Property count exceeds limit.", "RESOURCE_LIMIT");
      if (Array.isArray(field) && isObject(field[1])) {
        const parameters = Object.values(field[1]);
        check(parameters.length <= limits.maxParameters && parameters.every((v) =>
          !Array.isArray(v) || v.length <= limits.maxParameterValues), "Parameter limit exceeded.", "RESOURCE_LIMIT");
      }
      line(serializeProperty(field));
    }
    for (const [index, child] of children.entries()) visit(child, location + "[2][" + index + "]", depth + 1);
    line("END:" + name.toUpperCase());
  }
  try {
    check(components.length > 0, "Expected at least one calendar.", "JCAL_INVALID_COMPONENT");
    for (const [index, entry] of components.entries()) visit(entry, "$[" + index + "]", 1);
    return true;
  } catch (error) {
    diagnostics.push(errorDiagnostic(error, path));
    return false;
  }
}

export function parseJcal(input: string, options: RawParseOptions = {}): JcalParseResult {
  const limits = { ...DEFAULT_LIMITS, ...options };
  const diagnostics: Diagnostic[] = [];
  try {
    check(Object.values(limits).every((n) => Number.isSafeInteger(n) && n >= 0), "Invalid resource limit.", "RESOURCE_LIMIT");
    check(input.length <= limits.maxBytes && encoder.encode(input).length <= limits.maxBytes, "jCal exceeds byte limit.", "RESOURCE_LIMIT");
    const data = readJson(input, Math.min(64, limits.maxDepth), limits.maxStringLength);
    check(Array.isArray(data), "Expected a jCal object or stream.", "JCAL_NOT_ARRAY");
    const components = typeof data[0] === "string" ? [data] : data;
    if (processComponents(components, limits, diagnostics)) return { components, diagnostics };
  } catch (error) {
    diagnostics.push(errorDiagnostic(error, "$"));
  }
  return { components: null, diagnostics };
}

export function jcalToIcs(components: readonly JCalComponent[], options: RawParseOptions = {}): { text: string; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const lines: string[] = [];
  const ok = processComponents(components, options, diagnostics, lines);
  return { text: ok ? lines.join("\r\n") + "\r\n" : "", diagnostics };
}
