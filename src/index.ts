import { parseRaw, restoreOriginal as restoreRaw, type RawDocument, type RawParseOptions } from "./document/raw.js";
import { diag, type Diagnostic } from "./diagnostics/diagnostics.js";
import { parseSemantic } from "./adapters/ical/semantic.js";
import { compareDocuments, type Difference } from "./interchange/compare.js";
import type { SemanticCalendar } from "./domain/model.js";
import { inspectCalendar as inspectImpl, type InspectionResult, type EventView, type RecurrenceView, type TimeView } from "./interchange/inspect.js";
import { validateCalendar as validateImpl, type ValidationResult } from "./validation/validate.js";
import { convertCalendar as convertImpl, type ConvertOptions, type ConvertResult, type ConvertFormat } from "./transform/convert.js";
import { importDiscoveryBundle as importImpl, type ImportResult, type ImportOptions, DISCOVERY_SCHEMA } from "./adapters/purqiek/bundle.js";
import { DEFAULT_LIMITS } from "./document/raw.js";
import { VERSION, CODENAME } from "./version.js";

export { VERSION, CODENAME, DISCOVERY_SCHEMA, DEFAULT_LIMITS };
export type {
  InspectionResult,
  EventView,
  RecurrenceView,
  TimeView,
  ValidationResult,
  ConvertOptions,
  ConvertResult,
  ConvertFormat,
  ImportResult,
  ImportOptions,
  RawDocument,
  RawParseOptions,
  SemanticCalendar,
  Diagnostic,
  Difference,
};
export const inspectCalendar = inspectImpl;
export const validateCalendar = validateImpl;
export const convertCalendar = convertImpl;
export const importDiscoveryBundle = importImpl;
export { restoreOriginal as restoreRawOriginal };

export interface ParseResult {
  ok: boolean;
  document: RawDocument | null;
  calendar: SemanticCalendar | null;
  diagnostics: Diagnostic[];
}

export function parseCalendar(input: string | Uint8Array, options: RawParseOptions = {}): ParseResult {
  const raw = parseRaw(input, options);
  const diagnostics = [...raw.diagnostics];
  if (!raw.document) return { ok: false, document: null, calendar: null, diagnostics };
  const semantic = parseSemantic(raw.document);
  diagnostics.push(...semantic.diagnostics);
  return {
    ok: diagnostics.every((diagnostic) => diagnostic.severity !== "error"),
    document: raw.document,
    calendar: semantic.calendar,
    diagnostics,
  };
}

export interface RestoreResult {
  ok: boolean;
  bytes: Uint8Array | null;
  sha256: string | null;
  diagnostics: Diagnostic[];
}

export function restoreOriginal(input: string | Uint8Array, options: RawParseOptions = {}): RestoreResult {
  const raw = parseRaw(input, options);
  if (!raw.document) {
    return { ok: false, bytes: null, sha256: null, diagnostics: raw.diagnostics };
  }
  const bytes = restoreRaw(raw.document);
  return {
    ok: true,
    bytes,
    sha256: raw.document.sha256,
    diagnostics: raw.diagnostics,
  };
}

export interface CompareResult {
  status: "IDENTICAL" | "EQUIVALENT" | "DIFFERENT" | "FAILED";
  identicalBytes: boolean;
  equivalentStructure: boolean;
  differences: Difference[];
  aSha256: string | null;
  bSha256: string | null;
  diagnostics: Diagnostic[];
}

export function compareCalendar(a: string | Uint8Array, b: string | Uint8Array, options: RawParseOptions = {}): CompareResult {
  const rawA = parseRaw(a, options);
  const rawB = parseRaw(b, options);
  const diagnostics = [...rawA.diagnostics, ...rawB.diagnostics];
  if (!rawA.document || !rawB.document || diagnostics.some(d => d.status === "LOSSY" || d.severity === "error")) {
    diagnostics.push(diag("COMPARE_PARSE_FAILED", "error", "At least one input could not be parsed structurally."));
    return {
      status: "FAILED",
      identicalBytes: false,
      equivalentStructure: false,
      differences: [],
      aSha256: rawA.document?.sha256 ?? null,
      bSha256: rawB.document?.sha256 ?? null,
      diagnostics,
    };
  }
  const comparison = compareDocuments(rawA.document, rawB.document);
  return {
    status: comparison.identicalBytes ? "IDENTICAL" : comparison.equivalentStructure ? "EQUIVALENT" : "DIFFERENT",
    identicalBytes: comparison.identicalBytes,
    equivalentStructure: comparison.equivalentStructure,
    differences: comparison.differences,
    aSha256: rawA.document.sha256,
    bSha256: rawB.document.sha256,
    diagnostics,
  };
}
