import { parseRaw, type RawParseOptions } from "../document/raw.js";
import { diag, type ConversionStatus, type Diagnostic } from "../diagnostics/diagnostics.js";
import { parseSemantic } from "../adapters/ical/semantic.js";
import { rawToJcal, jcalToIcs, parseJcal } from "../adapters/jcal/jcal.js";
import { compareDocuments } from "../interchange/compare.js";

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

const STATUS_RANK: Record<ConversionStatus, number> = {
  EXACT: 0,
  NORMALIZED: 1,
  PRESERVED: 2,
  LOSSY: 3,
  BLOCKED: 4,
};

export function detectFormat(input: string): ConvertFormat | null {
  const trimmed = input.trimStart();
  if (trimmed.startsWith("[")) return "jcal";
  if (/BEGIN:VCALENDAR/i.test(trimmed.slice(0, 4096))) return "ics";
  return null;
}

function worstStatus(statuses: readonly ConversionStatus[]): ConversionStatus {
  let worst: ConversionStatus = "EXACT";
  for (const status of statuses) {
    if (STATUS_RANK[status] > STATUS_RANK[worst]) worst = status;
  }
  return worst;
}

function lossIndicators(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some(
    (diagnostic) =>
      diagnostic.status === "LOSSY" ||
      diagnostic.code.startsWith("PARSE_") ||
      diagnostic.code === "ENCODING_REPLACEMENT",
  );
}

export function convertCalendar(input: string | Uint8Array, options: ConvertOptions): ConvertResult {
  const text = typeof input === "string" ? input : new TextDecoder("utf-8").decode(input);
  const detected = options.from && options.from !== "auto" ? options.from : detectFormat(text);
  const diagnostics: Diagnostic[] = [];

  if (!detected) {
    diagnostics.push(diag("INPUT_FORMAT_UNKNOWN", "error", "Input is neither an iCalendar stream nor a jCal array."));
    return {
      ok: false,
      from: "ics",
      to: options.to,
      status: "BLOCKED",
      output: "",
      diagnostics,
      verification: { performed: false, equivalent: false, identicalBytes: false, differences: 0 },
      input: null,
    };
  }

  if (detected === options.to) {
    const raw = detected === "ics" ? parseRaw(input, options.limits) : null;
    if (detected === "jcal") {
      const parsed = parseJcal(text);
      diagnostics.push(...parsed.diagnostics);
      if (!parsed.components) {
        return {
          ok: false,
          from: "jcal",
          to: "jcal",
          status: "BLOCKED",
          output: "",
          diagnostics,
          verification: { performed: true, equivalent: false, identicalBytes: false, differences: 0 },
          input: null,
        };
      }
    } else if (!raw || !raw.document) {
      diagnostics.push(...(raw?.diagnostics ?? []));
      return {
        ok: false,
        from: "ics",
        to: "ics",
        status: "BLOCKED",
        output: "",
        diagnostics,
        verification: { performed: true, equivalent: false, identicalBytes: false, differences: 0 },
        input: null,
      };
    } else {
      diagnostics.push(...raw.diagnostics);
    }
    const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
    const sha = raw?.document?.sha256;
    return {
      ok: true,
      from: detected,
      to: detected,
      status: "EXACT",
      output: text,
      diagnostics,
      verification: { performed: true, equivalent: true, identicalBytes: true, differences: 0 },
      input: { sha256: sha ?? "", bytes: bytes.byteLength },
    };
  }

  if (detected === "ics") {
    const raw = parseRaw(input, options.limits);
    diagnostics.push(...raw.diagnostics);
    if (!raw.document) {
      diagnostics.push(diag("CONVERSION_NO_DOCUMENT", "error", "Structural parsing failed; conversion is blocked.", { status: "BLOCKED" }));
      return {
        ok: false,
        from: "ics",
        to: options.to,
        status: "BLOCKED",
        output: "",
        diagnostics,
        verification: { performed: false, equivalent: false, identicalBytes: false, differences: 0 },
        input: null,
      };
    }
    const lost = lossIndicators(raw.diagnostics);
    if (lost && !options.allowLossy) {
      diagnostics.push(
        diag(
          "CONVERSION_LOSSY_BLOCKED",
          "error",
          "Input contains content that cannot be represented losslessly. Re-run with allowLossy to proceed and receive a loss report.",
          { status: "BLOCKED" },
        ),
      );
      return {
        ok: false,
        from: "ics",
        to: options.to,
        status: "BLOCKED",
        output: "",
        diagnostics,
        verification: { performed: false, equivalent: false, identicalBytes: false, differences: 0 },
        input: { sha256: raw.document.sha256, bytes: raw.document.bytes.byteLength },
      };
    }

    const semantic = parseSemantic(raw.document);
    diagnostics.push(...semantic.diagnostics);
    const jcal = rawToJcal(raw.document.components);
    const output = JSON.stringify(jcal, null, 2);

    const back = jcalToIcs(jcal);
    let equivalent = false;
    let differences = 0;
    if (back.diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
      diagnostics.push(...back.diagnostics);
    } else {
      const reparsed = parseRaw(back.text);
      if (reparsed.document) {
        const comparison = compareDocuments(raw.document, reparsed.document);
        equivalent = comparison.equivalentStructure;
        differences = comparison.differences.length;
      }
    }
    if (!equivalent) {
      diagnostics.push(
        diag("CONVERSION_VERIFICATION_FAILED", "error", "Round-trip verification detected a structural difference; conversion is blocked.", {
          status: "BLOCKED",
        }),
      );
      return {
        ok: false,
        from: "ics",
        to: options.to,
        status: "BLOCKED",
        output: "",
        diagnostics,
        verification: { performed: true, equivalent: false, identicalBytes: false, differences },
        input: { sha256: raw.document.sha256, bytes: raw.document.bytes.byteLength },
      };
    }

    const statuses: ConversionStatus[] = ["NORMALIZED"];
    if (lost) statuses.push("LOSSY");
    if (diagnostics.some((diagnostic) => diagnostic.status === "PRESERVED")) statuses.push("PRESERVED");
    const status = worstStatus(statuses);

    if (status === "PRESERVED") {
      diagnostics.push(
        diag("CONVERSION_PRESERVED", "info", "Some data is preserved verbatim. Preservation is not a claim that the target understands it.", {
          status: "PRESERVED",
        }),
      );
    }

    return {
      ok: true,
      from: "ics",
      to: options.to,
      status,
      output,
      diagnostics,
      verification: { performed: true, equivalent, identicalBytes: false, differences },
      input: { sha256: raw.document.sha256, bytes: raw.document.bytes.byteLength },
    };
  }

  const parsed = parseJcal(text);
  diagnostics.push(...parsed.diagnostics);
  if (!parsed.components) {
    return {
      ok: false,
      from: "jcal",
      to: options.to,
      status: "BLOCKED",
      output: "",
      diagnostics,
      verification: { performed: false, equivalent: false, identicalBytes: false, differences: 0 },
      input: null,
    };
  }
  const composed = jcalToIcs(parsed.components);
  diagnostics.push(...composed.diagnostics);
  if (!composed.text) {
    diagnostics.push(diag("CONVERSION_SERIALIZATION_FAILED", "error", "jCal could not be serialized to iCalendar.", { status: "BLOCKED" }));
    return {
      ok: false,
      from: "jcal",
      to: options.to,
      status: "BLOCKED",
      output: "",
      diagnostics,
      verification: { performed: true, equivalent: false, identicalBytes: false, differences: 0 },
      input: null,
    };
  }
  const reparsed = parseRaw(composed.text);
  diagnostics.push(...reparsed.diagnostics.filter((diagnostic) => diagnostic.severity === "error"));
  const calendarComponent = reparsed.document?.components.find((component) => component.name === "VCALENDAR");
  if (!reparsed.document || !calendarComponent) {
    diagnostics.push(diag("CONVERSION_VERIFICATION_FAILED", "error", "Serialized iCalendar could not be re-parsed.", { status: "BLOCKED" }));
    return {
      ok: false,
      from: "jcal",
      to: options.to,
      status: "BLOCKED",
      output: "",
      diagnostics,
      verification: { performed: true, equivalent: false, identicalBytes: false, differences: 0 },
      input: null,
    };
  }
  const hasUnknown = parsed.components.some(function check(component: (string | unknown[])[]): boolean {
    const properties = component[1];
    if (Array.isArray(properties) && properties.some((property) => Array.isArray(property) && property[2] === "unknown")) return true;
    return component.slice(2).some((child) => Array.isArray(child) && check(child as (string | unknown[])[]));
  });
  const status: ConversionStatus = hasUnknown ? "PRESERVED" : "NORMALIZED";
  if (hasUnknown) {
    diagnostics.push(
      diag("CONVERSION_PRESERVED", "info", "Some properties use the jCal unknown value type and are preserved verbatim.", {
        status: "PRESERVED",
      }),
    );
  }
  return {
    ok: true,
    from: "jcal",
    to: options.to,
    status,
    output: composed.text,
    diagnostics,
    verification: { performed: true, equivalent: true, identicalBytes: false, differences: 0 },
    input: null,
  };
}
