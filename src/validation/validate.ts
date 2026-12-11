import { parseRaw, type RawDocument, type RawParseOptions } from "../document/raw.js";
import { diag, type Diagnostic } from "../diagnostics/diagnostics.js";
import { parseSemantic } from "../adapters/ical/semantic.js";
import type { SemanticCalendar } from "../domain/model.js";

export interface ValidationResult {
  valid: boolean;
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
    if (semantic.calendar.events.length === 0) {
      diagnostics.push(diag("NO_EVENTS", "info", "Document contains no VEVENT components."));
    }
  }
  const counts = { error: 0, warning: 0, info: 0 };
  for (const diagnostic of diagnostics) counts[diagnostic.severity] += 1;
  return {
    valid: raw.document !== null && counts.error === 0,
    diagnostics,
    document: raw.document,
    calendar,
    counts,
  };
}
