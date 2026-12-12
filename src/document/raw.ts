import { diag, type Diagnostic } from "../diagnostics/diagnostics.js";
import { sha256Hex } from "./sha256.js";

export const DEFAULT_LIMITS = {
  maxBytes: 5 * 1024 * 1024,
  maxComponents: 10_000,
  maxLineBytes: 256 * 1024,
  maxDepth: 16,
  maxPhysicalLines: 120_000,
  maxProperties: 80_000,
  maxParameters: 128,
  maxParameterValues: 512,
  maxStringLength: 262_144,
} as const;

export interface RawParamValue {
  value: string;
  quoted: boolean;
}

export interface RawParam {
  name: string;
  values: RawParamValue[];
}

export interface RawProperty {
  name: string;
  params: RawParam[];
  value: string;
  line: number;
  raw: string;
}

export interface RawComponent {
  name: string;
  properties: RawProperty[];
  components: RawComponent[];
  line: number;
}

export interface RawDocument {
  bytes: Uint8Array;
  sha256: string;
  text: string;
  lineEnding: "\r\n" | "\n" | "\r";
  components: RawComponent[];
}

export interface RawParseResult {
  document: RawDocument | null;
  diagnostics: Diagnostic[];
}

export type RawParseOptions = Partial<Record<keyof typeof DEFAULT_LIMITS, number>>;

const NAME_RE = /^[A-Za-z0-9-]+$/;

function detectLineEnding(text: string): "\r\n" | "\n" | "\r" {
  const crlf = text.indexOf("\r\n");
  const lf = text.indexOf("\n");
  const cr = text.indexOf("\r");
  if (crlf !== -1 && (lf === -1 || crlf <= lf)) return "\r\n";
  if (lf !== -1) return "\n";
  if (cr !== -1) return "\r";
  return "\r\n";
}

interface UnfoldedLine {
  text: string;
  line: number;
}

export function unfoldLines(text: string): { lines: UnfoldedLine[]; continuations: number } {
  const physical = text.split(/\r\n|\n|\r/);
  const lines: UnfoldedLine[] = [];
  let continuations = 0;
  for (let i = 0; i < physical.length; i += 1) {
    const line = physical[i]!;
    const previous = lines[lines.length - 1];
    if (previous && (line.startsWith(" ") || line.startsWith("\t"))) {
      previous.text += line.slice(1);
      continuations += 1;
      continue;
    }
    lines.push({ text: line, line: i + 1 });
  }
  return { lines, continuations };
}

export function parseContentLine(input: string, limits: RawParseOptions = {}): { name: string; params: RawParam[]; value: string } | null {
  if (/[\x00-\x08\x0a-\x1f\x7f]/.test(input)) return null;
  let inQuotes = false;
  let colon = -1;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ":" && !inQuotes) {
      colon = i;
      break;
    }
  }
  if (colon <= 0) return null;

  const left = input.slice(0, colon);
  const value = input.slice(colon + 1);
  const segments: string[] = [];
  let buffer = "";
  inQuotes = false;
  for (const ch of left) {
    if (ch === '"') inQuotes = !inQuotes;
    if (ch === ";" && !inQuotes) {
      if (segments.length >= (limits.maxParameters ?? DEFAULT_LIMITS.maxParameters)) return null;
      segments.push(buffer);
      buffer = "";
    } else {
      buffer += ch;
    }
  }
  segments.push(buffer);

  const name = segments[0] ?? "";
  if (!NAME_RE.test(name)) return null;

  const params: RawParam[] = [];
  for (const segment of segments.slice(1)) {
    const eq = segment.indexOf("=");
    if (eq <= 0 || !NAME_RE.test(segment.slice(0, eq))) return null;
    const paramName = segment.slice(0, eq).toUpperCase();
    const rawValues = segment.slice(eq + 1);
    const values: RawParamValue[] = [];
    let current = "";
    let closed = false;
    let quoted = false;
    let valueQuoted = false;
    for (const ch of rawValues) {
      if (ch === '"') {
        if (closed || (!quoted && current.length > 0)) return null;
        closed = quoted;
        quoted = !quoted;
        valueQuoted = true;
      } else if (ch === "," && !quoted) {
        if (values.length + 1 >= (limits.maxParameterValues ?? DEFAULT_LIMITS.maxParameterValues)) return null;
        closed = false;
        values.push({ value: current, quoted: valueQuoted });
        current = "";
        valueQuoted = false;
      } else {
        if (closed) return null;
        current += ch;
      }
    }
    values.push({ value: current, quoted: valueQuoted });
    params.push({ name: paramName, values });
  }

  return { name: name.toUpperCase(), params, value };
}

export function parseRaw(input: string | Uint8Array, options: RawParseOptions = {}): RawParseResult {
  const limits: Required<RawParseOptions> = { ...DEFAULT_LIMITS };
  for (const key of Object.keys(limits) as (keyof RawParseOptions)[]) {
    if (options[key] !== undefined) limits[key] = options[key]!;
  }
  function refuse(code: string, message: string): RawParseResult {
    return { document: null, diagnostics: [diag(code, "error", message, { status: "BLOCKED" })] };
  }
  if (Object.values(limits).some(value => !Number.isSafeInteger(value) || value < 1)) {
    return refuse("RESOURCE_LIMIT", "Limits must be positive safe integers.");
  }
  if (input.length > limits.maxBytes) return refuse("RESOURCE_LIMIT", "Input exceeds the byte limit.");
  const diagnostics: Diagnostic[] = [];
  let bytes: Uint8Array;
  if (typeof input === "string") {
    bytes = new TextEncoder().encode(input);
  } else {
    bytes = input;
  }

  if (bytes.byteLength > limits.maxBytes) {
    diagnostics.push(
      diag("RESOURCE_LIMIT", "error", `Input exceeds the ${limits.maxBytes} byte size limit.`, {
        originalValue: String(bytes.byteLength),
      }),
    );
    return { document: null, diagnostics };
  }

  let physical = 1;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 10 && bytes[i] !== 13) continue;
    if (bytes[i] === 13 && bytes[i + 1] === 10) i++;
    if (i + 1 < bytes.length && ++physical > limits.maxPhysicalLines) {
      return refuse("PHYSICAL_LINE_LIMIT", "Too many physical lines.");
    }
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // RFC 5545 section 3.1 allows receivers to repair a fold inside a UTF-8 sequence.
    const unfolded = new Uint8Array(bytes.length);
    let n = 0;
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === 13 && bytes[i + 1] === 10 && (bytes[i + 2] === 32 || bytes[i + 2] === 9)) i += 2;
      else unfolded[n++] = bytes[i]!;
    }
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(unfolded.subarray(0, n));
      diagnostics.push(diag("UTF8_FOLD_RECOVERED", "info", "Decoded a folded UTF-8 sequence after unfolding bytes."));
    } catch {
      text = new TextDecoder("utf-8").decode(bytes);
      diagnostics.push(diag("ENCODING_REPLACEMENT", "error", "Invalid UTF-8 sequences were replaced in the preview.", { status: "LOSSY" }));
    }
  }

  if (text.includes("\u0000")) {
    diagnostics.push(diag("BINARY_INPUT", "error", "Input contains NUL bytes and is not a text calendar document."));
    return { document: null, diagnostics };
  }

  if (/^[ \t]|\n\n[ \t]/.test(text.replace(/\r\n?/g, "\n"))) {
    return refuse("PARSE_INVALID_FOLD", "Continuation has no preceding content line.");
  }
  const { lines } = unfoldLines(text);
  let propertyCount = 0;
  const encoder = new TextEncoder();
  const roots: RawComponent[] = [];
  const stack: RawComponent[] = [];
  let componentCount = 0;
  let lostLines = 0;

  for (const entry of lines) {
    const lineText = entry.text;
    if (lineText.length === 0) continue;
    if (diagnostics.length >= 1024) return refuse("DIAGNOSTIC_LIMIT", "Too many input errors.");
    if (lineText.length > limits.maxStringLength || encoder.encode(lineText).byteLength > limits.maxLineBytes) {
      diagnostics.push(
        diag("LINE_LIMIT", "error", `Line ${entry.line} exceeds the maximum supported line length.`, {
          sourcePath: `line:${entry.line}`,
        }),
      );
      lostLines += 1;
      continue;
    }

    const parsed = parseContentLine(lineText, limits);
    if (!parsed) {
      diagnostics.push(
        diag("PARSE_INVALID_LINE", "error", `Line ${entry.line} is not a valid iCalendar content line.`, {
          sourcePath: `line:${entry.line}`,
          originalValue: lineText.slice(0, 200),
        }),
      );
      lostLines += 1;
      continue;
    }

    if ((parsed.name === "BEGIN" || parsed.name === "END") && (parsed.params.length || !NAME_RE.test(parsed.value))) {
      return refuse("PARSE_INVALID_COMPONENT", "Malformed component delimiter.");
    }
    if (parsed.name === "BEGIN") {
      const componentName = parsed.value.trim().toUpperCase();
      if (!NAME_RE.test(componentName)) {
        diagnostics.push(
          diag("PARSE_INVALID_COMPONENT", "error", `Invalid component name "${parsed.value}".`, {
            sourcePath: `line:${entry.line}`,
          }),
        );
        lostLines += 1;
        continue;
      }
      componentCount += 1;
      if (componentCount > limits.maxComponents) {
        diagnostics.push(
          diag("COMPONENT_LIMIT", "error", `Document exceeds the ${limits.maxComponents} component limit.`),
        );
        return { document: null, diagnostics };
      }
      if (stack.length >= limits.maxDepth) {
        diagnostics.push(
          diag("DEPTH_LIMIT", "error", `Component nesting exceeds the ${limits.maxDepth} level limit at line ${entry.line}.`, {
            sourcePath: `line:${entry.line}`,
            originalValue: componentName,
          }),
        );
        return { document: null, diagnostics };
      }
      const component: RawComponent = { name: componentName, properties: [], components: [], line: entry.line };
      const parent = stack[stack.length - 1];
      if (parent) parent.components.push(component);
      else roots.push(component);
      stack.push(component);
      continue;
    }

    if (parsed.name === "END") {
      const closing = parsed.value.trim().toUpperCase();
      const current = stack.pop();
      if (!current) {
        diagnostics.push(
          diag("PARSE_UNBALANCED_END", "error", `Unexpected END:${closing} on line ${entry.line}.`, {
            sourcePath: `line:${entry.line}`,
          }),
        );
        lostLines += 1;
      } else if (current.name !== closing) {
        diagnostics.push(
          diag("PARSE_UNBALANCED_END", "error", `END:${closing} closes BEGIN:${current.name} on line ${entry.line}.`, {
            sourcePath: `line:${entry.line}`,
            originalValue: `BEGIN:${current.name}`,
            transformedValue: `END:${closing}`,
          }),
        );
        lostLines += 1;
      }
      continue;
    }

    const parent = stack[stack.length - 1];
    if (!parent) {
      diagnostics.push(
        diag("PARSE_ORPHAN_PROPERTY", "warning", `Property ${parsed.name} found outside any component.`, {
          sourcePath: `line:${entry.line}`,
          originalValue: lineText.slice(0, 200),
        }),
      );
      lostLines += 1;
      continue;
    }

    if (++propertyCount > limits.maxProperties) return refuse("PROPERTY_LIMIT", "Too many properties.");
    parent.properties.push({
      name: parsed.name,
      params: parsed.params,
      value: parsed.value,
      line: entry.line,
      raw: lineText,
    });
  }

  if (stack.length > 0) {
    for (const open of stack) {
      diagnostics.push(
        diag("PARSE_UNCLOSED_COMPONENT", "error", `Component ${open.name} is never closed.`, {
          sourcePath: `${open.name}@line:${open.line}`,
        }),
      );
    }
    lostLines += 1;
  }

  if (lostLines > 0) {
    diagnostics.push(
      diag("PARSE_DATA_DROPPED", "warning", `${lostLines} line(s) could not be represented in the structural model.`, {
        status: "LOSSY",
      }),
    );
  }

  if (!roots.some((root) => root.name === "VCALENDAR")) {
    diagnostics.push(diag("PARSE_NO_CALENDAR", "error", "Document contains no VCALENDAR component."));
  }

  if (roots.length === 0 && diagnostics.every((d) => d.severity !== "error")) {
    diagnostics.push(diag("PARSE_EMPTY", "error", "Document contains no components."));
  }

  const document: RawDocument | null = roots.length > 0 || diagnostics.every((d) => d.severity !== "error")
    ? {
        bytes: new Uint8Array(bytes),
        sha256: sha256Hex(bytes),
        text,
        lineEnding: detectLineEnding(text),
        components: roots,
      }
    : null;

  return { document, diagnostics };
}

export function restoreOriginal(document: RawDocument): Uint8Array {
  return new Uint8Array(document.bytes);
}

export function findComponents(components: readonly RawComponent[], name: string): RawComponent[] {
  const found: RawComponent[] = [];
  for (const component of components) {
    if (component.name === name) found.push(component);
    found.push(...findComponents(component.components, name));
  }
  return found;
}

export function getProperty(component: RawComponent, name: string): RawProperty | undefined {
  return component.properties.find((property) => property.name === name);
}

export function getProperties(component: RawComponent, name: string): RawProperty[] {
  return component.properties.filter((property) => property.name === name);
}

export function decodeParameter(value: string): string {
  return value.replace(/\^['^n]/g, (pair) => pair === "^n" ? "\n" : pair === "^'" ? '"' : "^");
}

export function paramValue(property: RawProperty, name: string): string | undefined {
  const raw = property.params.find((param) => param.name === name)?.values[0]?.value;
  return raw === undefined ? undefined : decodeParameter(raw);
}

export function decodeTextValue(value: string): string {
  let result = "";
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    if (ch !== "\\") {
      result += ch;
      continue;
    }
    const next = value[i + 1];
    if (next === undefined) {
      result += "\\";
      continue;
    }
    i += 1;
    if (next === "n" || next === "N") result += "\n";
    else if (next === "\\" || next === ";" || next === ",") result += next;
    else result += `\\${next}`;
  }
  return result;
}

export function encodeTextValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
}
