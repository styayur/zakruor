import { DEFAULT_LIMITS, type RawParseOptions } from "../document/raw.js";
import { diag, type ConversionStatus, type Diagnostic } from "../diagnostics/diagnostics.js";
import { validateCalendar } from "../validation/validate.js";
import { sha256Hex } from "../document/sha256.js";
import { rawToJcal, jcalToIcs, parseJcal } from "../adapters/jcal/jcal.js";
import { compareDocuments, sameJcal } from "../interchange/compare.js";

export type ConvertFormat = "ics" | "jcal";

export interface ConvertOptions {
  from?: "auto" | ConvertFormat;
  to: ConvertFormat;
  allowLossy?: boolean;
  limits?: RawParseOptions;
}

export interface ConvertResult {
  ok: boolean;
  from: ConvertFormat;
  to: ConvertFormat;
  status: ConversionStatus;
  output: string;
  diagnostics: Diagnostic[];
  verification: {
    performed: boolean;
    equivalent: boolean;
    identicalBytes: boolean;
    differences: number;
  };
  input: { sha256: string; bytes: number } | null;
}

export function detectFormat(input: string): ConvertFormat | null {
  const trimmed = input.trimStart();
  if (trimmed.startsWith("[")) return "jcal";
  if (/BEGIN:VCALENDAR/i.test(trimmed.slice(0, 4096))) return "ics";
  return null;
}

export function convertCalendar(input: string | Uint8Array, options: ConvertOptions): ConvertResult {
  const diagnostics: Diagnostic[] = [];
  const encoder = new TextEncoder();
  const to = options.to;
  let from: ConvertFormat = options.from === "jcal" ? "jcal" : "ics";
  let source: ConvertResult["input"] = null;
  function blocked(code: string, message: string, differences = 0): ConvertResult {
    diagnostics.push(diag(code, "error", message, { status: "BLOCKED" }));
    return { ok: false, from, to, output: "", status: "BLOCKED", diagnostics, input: source,
      verification: { performed: differences > 0, equivalent: false, identicalBytes: false, differences } };
  }
  const max = options.limits?.maxBytes ?? DEFAULT_LIMITS.maxBytes;
  if (!Number.isSafeInteger(max) || input.length > max) return blocked("RESOURCE_LIMIT", "Input exceeds the byte limit.");
  const bytes = typeof input === "string" ? encoder.encode(input) : input;
  if (bytes.length > max) return blocked("RESOURCE_LIMIT", "Input exceeds the byte limit.");
  source = { sha256: sha256Hex(bytes), bytes: bytes.length };
  // ignoreBOM keeps U+FEFF in the text when returning byte-exact output.
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  const detected = options.from && options.from !== "auto" ? options.from : detectFormat(text);
  if (!detected || !["ics", "jcal"].includes(to)) return blocked("INPUT_FORMAT_UNKNOWN", "Unsupported format.");
  from = detected;
  if (typeof input === "string" && text !== input) return blocked("INVALID_UNICODE", "Unpaired surrogate in input.");
  const reencoded = encoder.encode(text);
  const identical = reencoded.length === bytes.length && reencoded.every((byte, i) => byte === bytes[i]);
  if ((from === "jcal" || from === to) && !identical) {
    return blocked("ENCODING_INVALID", "Input cannot be represented as exact UTF-8 text.");
  }
  const parsed = from === "jcal" ? parseJcal(text.replace(/^\uFEFF/, ""), options.limits) : undefined;
  if (parsed) {
    diagnostics.push(...parsed.diagnostics);
    if (!parsed.components) return blocked("JCAL_INVALID", "Invalid jCal.");
  }
  if (from === to) {
    if (parsed?.components) {
      const rendered = jcalToIcs(parsed.components, options.limits);
      const checked = validateCalendar(rendered.text, options.limits);
      diagnostics.push(...rendered.diagnostics, ...checked.diagnostics);
      if (!checked.valid || diagnostics.some(d => d.status === "BLOCKED" || d.severity === "error")) {
        return blocked("INVALID_CALENDAR", "The jCal content cannot be validated.");
      }
    }
    if (from === "ics") {
      const checked = validateCalendar(input, options.limits);
      diagnostics.push(...checked.diagnostics);
      if (!checked.document || diagnostics.some(d => d.status === "BLOCKED" || d.status === "LOSSY" || d.severity === "error")) {
        return blocked("INVALID_CALENDAR", "Use restoreOriginal for recovery of invalid input.");
      }
    }
    return { ok: true, from, to, status: "EXACT", output: text, diagnostics, input: source,
      verification: { performed: true, equivalent: true, identicalBytes: true, differences: 0 } };
  }

  const original = from === "ics" ? validateCalendar(input, options.limits) : undefined;
  if (original) diagnostics.push(...original.diagnostics);
  const lost = diagnostics.some(d => d.status === "LOSSY");
  if (lost && options.allowLossy !== true) {
    return blocked("CONVERSION_LOSSY_BLOCKED", "Review dropped input and explicitly set allowLossy to proceed.");
  }
  if ((original && !original.document) || diagnostics.some(d => d.status === "BLOCKED" ||
      (d.severity === "error" && !(lost && ["PARSE_INVALID_LINE", "LINE_LIMIT", "ENCODING_REPLACEMENT"].includes(d.code))))) {
    return blocked("CONVERSION_INVALID", "Input cannot be faithfully represented.");
  }
  const jcal = parsed?.components ?? rawToJcal(original!.document!.components, diagnostics);
  const composed = jcalToIcs(jcal, options.limits);
  diagnostics.push(...composed.diagnostics);
  if (!composed.text || composed.diagnostics.some(d => d.severity === "error")) {
    return blocked("CONVERSION_SERIALIZATION_FAILED", "Serialization failed.");
  }
  const back = validateCalendar(composed.text, options.limits);
  if (!back.document || !back.valid || back.diagnostics.some(d => d.status === "BLOCKED" || d.status === "LOSSY")) {
    diagnostics.push(...back.diagnostics);
    return blocked("CONVERSION_VERIFICATION_FAILED", "Generated iCalendar failed validation.", 1);
  }
  if (!original) diagnostics.push(...back.diagnostics);
  const comparison = original?.document ? compareDocuments(original.document, back.document) : undefined;
  const roundtrip = rawToJcal(back.document.components, diagnostics);
  if (!sameJcal(jcal, roundtrip) || comparison?.equivalentStructure === false) {
    return blocked("CONVERSION_VERIFICATION_FAILED", "Typed calendar values changed on round trip.", comparison?.differences.length || 1);
  }
  const output = to === "ics" ? composed.text : JSON.stringify(jcal, null, 2);
  if (encoder.encode(output).length > max) return blocked("RESOURCE_LIMIT", "Converted output exceeds the configured byte limit.");
  if (lost) diagnostics.push(diag("LOSSY_AUTHORIZED", "info", "Caller set allowLossy=true for this input digest.", { status: "LOSSY" }));
  const preserved = diagnostics.some(d => d.status === "PRESERVED");
  diagnostics.push(diag("CONVERSION_NORMALIZED", "info", "Converted typed values, parameter encoding, escaping and line folding."));
  return { ok: true, from, to, status: lost ? "LOSSY" : preserved ? "PRESERVED" : "NORMALIZED",
    output, diagnostics, input: source,
    verification: { performed: true, equivalent: !lost, identicalBytes: false, differences: 0 } };
}
