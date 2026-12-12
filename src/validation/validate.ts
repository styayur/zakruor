import { parseRaw, type RawDocument, type RawParseOptions } from "../document/raw.js";
import { countBySeverity, diag, type Diagnostic } from "../diagnostics/diagnostics.js";
import { parseSemantic } from "../adapters/ical/semantic.js";
import type { SemanticCalendar } from "../domain/model.js";

export interface ValidationResult {
  valid: boolean;
  structure: "VALID" | "INVALID";
  semantics: "VALID" | "INVALID" | "UNVERIFIABLE";
  conformance: "VALID_WITHIN_SCOPE" | "INVALID" | "UNVERIFIABLE";
  preserved: string[];
  unsupported: string[];
  unverifiable: string[];
  diagnostics: Diagnostic[];
  document: RawDocument | null;
  calendar: SemanticCalendar | null;
  counts: { error: number; warning: number; info: number };
}

export function validateCalendar(input: string | Uint8Array, options: RawParseOptions = {}): ValidationResult {
  const raw = parseRaw(input, options);
  const diagnostics = [...raw.diagnostics];
  let calendar: SemanticCalendar | null = null;
  if (raw.document) {
    const semantic = parseSemantic(raw.document);
    calendar = semantic.calendar;
    diagnostics.push(...semantic.diagnostics);
    if (!calendar.events.length) diagnostics.push(diag("NO_EVENTS", "info", "Document contains no VEVENT components."));
  }
  const counts = countBySeverity(diagnostics);
  const codes = (filter: (entry: Diagnostic) => boolean) => [...new Set(diagnostics.filter(filter).map(d => d.code))];
  const preserved = codes(d => d.status === "PRESERVED");
  const unsupported = codes(d => d.code.includes("UNSUPPORTED"));
  const unverifiable = codes(d => d.code.includes("UNVERIFIABLE") || d.status === "BLOCKED" && d.severity !== "error");
  const structure = raw.document && !raw.diagnostics.some(d => d.severity === "error" || d.status === "LOSSY") &&
    !diagnostics.some(d => ["INVALID_ROOT", "INVALID_NESTING", "MISPLACED_PROPERTY"].includes(d.code)) ? "VALID" : "INVALID";
  const semantics = structure === "INVALID" ? "UNVERIFIABLE" : counts.error ? "INVALID" :
    unsupported.length || unverifiable.length || preserved.length ? "UNVERIFIABLE" : "VALID";
  const valid = structure === "VALID" && counts.error === 0;
  return {
    valid, structure, semantics, conformance: !valid ? "INVALID" : semantics === "VALID" ? "VALID_WITHIN_SCOPE" : "UNVERIFIABLE",
    preserved, unsupported, unverifiable, diagnostics, document: raw.document, calendar, counts,
  };
}
