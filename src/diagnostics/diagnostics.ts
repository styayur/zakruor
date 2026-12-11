export type ConversionStatus = "EXACT" | "NORMALIZED" | "PRESERVED" | "LOSSY" | "BLOCKED";

export type Severity = "error" | "warning" | "info";

export interface Diagnostic {
  code: string;
  severity: Severity;
  message: string;
  sourcePath?: string;
  targetPath?: string;
  originalValue?: string;
  transformedValue?: string;
  status?: ConversionStatus;
}

export function diag(
  code: string,
  severity: Severity,
  message: string,
  extra: Omit<Diagnostic, "code" | "severity" | "message"> = {},
): Diagnostic {
  return { code, severity, message, ...extra };
}

export function highestSeverity(diagnostics: readonly Diagnostic[]): Severity | null {
  let result: Severity | null = null;
  for (const d of diagnostics) {
    if (d.severity === "error") return "error";
    if (d.severity === "warning") result = "warning";
    else if (result === null) result = "info";
  }
  return result;
}

export function countBySeverity(diagnostics: readonly Diagnostic[]): Record<Severity, number> {
  const counts: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const d of diagnostics) counts[d.severity] += 1;
  return counts;
}
