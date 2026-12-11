import { readFileSync, writeFileSync, realpathSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import {
  inspectCalendar,
  validateCalendar,
  convertCalendar,
  compareCalendar,
  restoreOriginal,
  importDiscoveryBundle,
  VERSION,
  CODENAME,
  type InspectionResult,
  type ConvertResult,
  type ImportResult,
} from "../../../src/index.js";

const EXIT = {
  OK: 0,
  VALIDATION: 1,
  USAGE: 2,
  BLOCKED: 3,
  INTERNAL: 4,
  IO: 5,
} as const;

interface ParsedArgs {
  command: string;
  positional: string[];
  flags: Map<string, string | boolean>;
}

const FLAG_ALIASES: Record<string, string> = { h: "help", v: "version", o: "output", f: "force", j: "json" };

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags = new Map<string, string | boolean>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq !== -1) {
        flags.set(arg.slice(2, eq), arg.slice(eq + 1));
      } else {
        const name = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("-")) {
          flags.set(name, next);
          i += 1;
        } else {
          flags.set(name, true);
        }
      }
      continue;
    }
    if (arg.startsWith("-") && arg.length > 1) {
      const name = FLAG_ALIASES[arg.slice(1)] ?? arg.slice(1);
      flags.set(name, true);
      continue;
    }
    positional.push(arg);
  }
  return { command: positional.shift() ?? "", positional, flags };
}

function has(flags: ParsedArgs["flags"], name: string): boolean {
  return flags.has(name) && flags.get(name) !== "false";
}

function flagValue(flags: ParsedArgs["flags"], name: string): string | undefined {
  const value = flags.get(name);
  return typeof value === "string" ? value : undefined;
}

const HELP = `zakruor ${VERSION} (${CODENAME}) — auditable, local-first calendar data interoperability

Usage:
  zakruor <command> [options]

Commands:
  inspect <file>                 Inspect format, components, semantics and diagnostics
  validate <file>                Validate an iCalendar document
  convert <file> --to <jcal|ics> Convert between iCalendar and jCal
  roundtrip <file>               Convert ICS -> jCal -> ICS and verify equivalence
  import-discovery <bundle>      Inspect a Purqiek Discovery Bundle (optionally emit ICS)

Global options:
  -h, --help                     Show this help
  -v, --version                  Print the version
  --json                         Machine-readable JSON on stdout (no other output)
  -o, --output <path>            Write the primary artifact to a file
  -f, --force                    Allow overwriting the input file

Command options:
  --from <auto|ics|jcal>         Input format (default: auto-detect)
  --allow-lossy                  Permit a LOSSY import to write ICS with declared exclusions
  --to-ics <path>                (import-discovery) write generated ICS to a file

Exit codes:
  0  success
  1  validation errors were found
  2  usage error
  3  conversion or import blocked (including refused lossy conversion)
  4  internal error
  5  file input/output error

Examples:
  zakruor inspect event.ics
  zakruor validate event.ics --json
  zakruor convert event.ics --to jcal --output event.json
  zakruor convert event.json --from jcal --to ics
  zakruor roundtrip event.ics
  zakruor import-discovery collection.json --to-ics collection.ics
`;

function readInput(path: string): { text: string; bytes: Uint8Array; name: string } {
  if (path === "-") {
    const bytes = new Uint8Array(readFileSync(0));
    return { text: new TextDecoder().decode(bytes), bytes, name: "<stdin>" };
  }
  const bytes = new Uint8Array(readFileSync(path));
  return { text: new TextDecoder("utf-8").decode(bytes), bytes, name: path };
}

function assertNotOverwriting(input: string, output: string | undefined, force: boolean): void {
  if (!output || force || input === "-" || !existsSync(output)) return;
  const samePath = resolve(input) === resolve(output) || (() => {
    try {
      return realpathSync(input) === realpathSync(output);
    } catch {
      return false;
    }
  })();
  if (samePath) {
    throw new UsageError("Refusing to overwrite the input file. Pass --force to override explicitly.");
  }
}

class UsageError extends Error {}

function writeOutput(path: string | undefined, content: string): void {
  if (path) writeFileSync(path, content, "utf8");
  else process.stdout.write(content.endsWith("\n") ? content : `${content}\n`);
}

function withoutDocument(inspection: InspectionResult): Omit<InspectionResult, "document"> {
  const { document: _document, ...rest } = inspection;
  return rest;
}

function printDiagnosticsHuman(diagnostics: InspectionResult["diagnostics"], limit = 20): void {
  for (const diagnostic of diagnostics.slice(0, limit)) {
    process.stderr.write(`[${diagnostic.severity}] ${diagnostic.code}: ${diagnostic.message}\n`);
  }
  if (diagnostics.length > limit) process.stderr.write(`... ${diagnostics.length - limit} more diagnostics\n`);
}

function inspectCommand(args: ParsedArgs): number {
  const inputPath = args.positional[0];
  if (!inputPath) throw new UsageError("inspect requires an input file.");
  const input = readInput(inputPath);
  const inspection = inspectCalendar(input.bytes);
  const json = has(args.flags, "json");
  const output = flagValue(args.flags, "output");
  assertNotOverwriting(inputPath, output, has(args.flags, "force"));

  if (json) {
    writeOutput(output, JSON.stringify(withoutDocument(inspection), null, 2));
  } else {
    const lines: string[] = [];
    lines.push(`Format:   iCalendar (ICS), SHA-256 ${inspection.input.sha256 || "n/a"}`);
    lines.push(`Calendars: ${inspection.calendar ? 1 : 0}  Events: ${inspection.events.length}  Components: ${JSON.stringify(inspection.calendar?.counts ?? {})}`);
    if (inspection.calendar?.timezones.length) {
      lines.push(`Timezones: ${inspection.calendar.timezones.map((zone) => `${zone.tzid}${zone.hasDefinition ? "" : " (no VTIMEZONE)"}`).join(", ")}`);
    }
    for (const event of inspection.events.slice(0, 20)) {
      const start = event.start ? `${event.start.value}${event.start.timezone ? ` [${event.start.timezone}]` : ""}` : "no start";
      const recurrence = event.recurring ? ` recurring(${event.rrule ?? "RDATE"})` : "";
      lines.push(`- ${event.summary ?? "(untitled)"} ${start}${recurrence}`);
    }
    const counts = inspection.diagnostics.reduce(
      (accumulator, diagnostic) => {
        accumulator[diagnostic.severity] += 1;
        return accumulator;
      },
      { error: 0, warning: 0, info: 0 },
    );
    lines.push(`Diagnostics: ${counts.error} error(s), ${counts.warning} warning(s), ${counts.info} info`);
    if (inspection.capabilities.preserved.length) lines.push(`Preserved Only: ${inspection.capabilities.preserved.join("; ")}`);
    if (inspection.capabilities.unsupported.length) lines.push(`Unsupported: ${inspection.capabilities.unsupported.join("; ")}`);
    writeOutput(output, lines.join("\n"));
    printDiagnosticsHuman(inspection.diagnostics.filter((diagnostic) => diagnostic.severity !== "info"));
  }
  return inspection.ok ? EXIT.OK : EXIT.VALIDATION;
}

function validateCommand(args: ParsedArgs): number {
  const inputPath = args.positional[0];
  if (!inputPath) throw new UsageError("validate requires an input file.");
  const input = readInput(inputPath);
  const result = validateCalendar(input.bytes);
  const json = has(args.flags, "json");
  const output = flagValue(args.flags, "output");
  assertNotOverwriting(inputPath, output, has(args.flags, "force"));
  if (json) {
    writeOutput(output, JSON.stringify({ valid: result.valid, counts: result.counts, diagnostics: result.diagnostics }, null, 2));
  } else {
    writeOutput(output, result.valid ? `valid (${result.counts.warning} warning(s), ${result.counts.info} info)` : `invalid (${result.counts.error} error(s), ${result.counts.warning} warning(s))`);
    printDiagnosticsHuman(result.diagnostics.filter((diagnostic) => diagnostic.severity !== "info"));
  }
  return result.valid ? EXIT.OK : EXIT.VALIDATION;
}

function convertCommand(args: ParsedArgs): number {
  const inputPath = args.positional[0];
  if (!inputPath) throw new UsageError("convert requires an input file.");
  const to = flagValue(args.flags, "to");
  if (to !== "jcal" && to !== "ics") throw new UsageError("convert requires --to jcal or --to ics.");
  const fromFlag = flagValue(args.flags, "from");
  if (fromFlag && !["auto", "ics", "jcal"].includes(fromFlag)) throw new UsageError("--from must be auto, ics or jcal.");
  const input = readInput(inputPath);
  const outputPath = flagValue(args.flags, "output");
  assertNotOverwriting(inputPath, outputPath, has(args.flags, "force"));
  const result: ConvertResult = convertCalendar(input.bytes, {
    to,
    from: (fromFlag ?? "auto") as "auto" | "ics" | "jcal",
    allowLossy: has(args.flags, "allow-lossy"),
  });
  const json = has(args.flags, "json");
  if (json) {
    const payload = { ...result, output: outputPath ? undefined : result.output };
    writeOutput(outputPath ?? undefined, JSON.stringify(payload, null, 2));
  } else if (result.ok) {
    writeOutput(outputPath ?? undefined, result.output);
    for (const diagnostic of result.diagnostics.filter((entry) => entry.severity !== "info")) {
      process.stderr.write(`[${diagnostic.severity}] ${diagnostic.code}: ${diagnostic.message}\n`);
    }
    process.stderr.write(`status: ${result.status}\n`);
  } else {
    printDiagnosticsHuman(result.diagnostics);
    process.stderr.write(`conversion blocked\n`);
  }
  return result.ok ? EXIT.OK : EXIT.BLOCKED;
}

function roundtripCommand(args: ParsedArgs): number {
  const inputPath = args.positional[0];
  if (!inputPath) throw new UsageError("roundtrip requires an input ICS file.");
  const input = readInput(inputPath);
  const forward = convertCalendar(input.bytes, { to: "jcal", allowLossy: has(args.flags, "allow-lossy") });
  if (!forward.ok) {
    if (has(args.flags, "json")) {
      writeOutput(undefined, JSON.stringify(forward, null, 2));
    } else {
      printDiagnosticsHuman(forward.diagnostics);
    }
    return EXIT.BLOCKED;
  }
  const back = convertCalendar(forward.output, { to: "ics" });
  const comparison = compareCalendar(input.bytes, back.output);
  const restored = restoreOriginal(input.bytes);
  const bytesIdentical = restored.ok && restored.bytes !== null && comparison.aSha256 === restored.sha256;
  const payload = {
    forward: { status: forward.status, verification: forward.verification },
    back: { status: back.status, verification: back.verification },
    comparison: { status: comparison.status, differences: comparison.differences },
    restore: { ok: restored.ok, sha256: restored.sha256, originalSha256: comparison.aSha256, bytesAvailable: restored.bytes !== null },
    bytesVerified: bytesIdentical,
  };
  const ok = back.ok && comparison.status !== "DIFFERENT" && comparison.status !== "FAILED" && bytesIdentical;
  if (has(args.flags, "json")) {
    writeOutput(flagValue(args.flags, "output"), JSON.stringify({ ok, ...payload }, null, 2));
  } else {
    const lines = [
      `jCal status: ${forward.status}`,
      `ICS status:  ${back.status}`,
      `Comparison:  ${comparison.status} (${comparison.differences.length} difference(s))`,
      `Restore:     SHA-256 ${restored.sha256} (byte-exact restore available)`,
    ];
    writeOutput(flagValue(args.flags, "output"), lines.join("\n"));
    for (const diagnostic of [...forward.diagnostics, ...back.diagnostics].filter((entry) => entry.severity !== "info")) {
      process.stderr.write(`[${diagnostic.severity}] ${diagnostic.code}: ${diagnostic.message}\n`);
    }
  }
  return ok ? EXIT.OK : EXIT.BLOCKED;
}

function importCommand(args: ParsedArgs): number {
  const inputPath = args.positional[0];
  if (!inputPath) throw new UsageError("import-discovery requires a Discovery Bundle JSON file.");
  const input = readInput(inputPath);
  const result: ImportResult = importDiscoveryBundle(input.text);
  const icsPath = flagValue(args.flags, "to-ics");
  if (icsPath) {
    if (!result.ics || result.status === "BLOCKED") {
      printDiagnosticsHuman(result.diagnostics);
      process.stderr.write("no ICS was written\n");
      return EXIT.BLOCKED;
    }
    if (result.status === "LOSSY" && !has(args.flags, "allow-lossy")) {
      printDiagnosticsHuman(result.diagnostics);
      process.stderr.write("ICS not written: import reports LOSSY. Pass --allow-lossy to write with declared exclusions.\n");
      return EXIT.BLOCKED;
    }
    writeFileSync(icsPath, result.ics.text, "utf8");
  }
  if (has(args.flags, "json")) {
    writeOutput(flagValue(args.flags, "output"), JSON.stringify(result, null, 2));
  } else {
    const lines = [
      `Schema:     ${result.schema ?? "unknown"}`,
      `Resources:  ${result.counts.resources}  Candidates: ${result.counts.eventCandidates}  Evidence: ${result.counts.evidence}`,
      `Status:     ${result.status}`,
    ];
    if (result.ics) {
      lines.push(`ICS events: ${result.ics.eventCount} included, ${result.ics.excluded.length} excluded${icsPath ? ` -> ${icsPath}` : ""}`);
      for (const excluded of result.ics.excluded) lines.push(`  excluded ${excluded.id}: ${excluded.code} (${excluded.reason})`);
    }
    writeOutput(flagValue(args.flags, "output"), lines.join("\n"));
    printDiagnosticsHuman(result.diagnostics.filter((diagnostic) => diagnostic.severity !== "info"));
  }
  return result.ok ? EXIT.OK : EXIT.BLOCKED;
}

export function main(argv: string[]): number {
  const args = parseArgs(argv);
  if (has(args.flags, "version") || args.command === "version") {
    process.stdout.write(`zakruor ${VERSION}\n`);
    return EXIT.OK;
  }
  if (!args.command || has(args.flags, "help") || args.command === "help") {
    process.stdout.write(HELP);
    return EXIT.OK;
  }
  switch (args.command) {
    case "inspect":
      return inspectCommand(args);
    case "validate":
      return validateCommand(args);
    case "convert":
      return convertCommand(args);
    case "roundtrip":
      return roundtripCommand(args);
    case "import-discovery":
      return importCommand(args);
    default:
      throw new UsageError(`Unknown command "${args.command}". Run "zakruor --help".`);
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError) {
    process.stderr.write(`error: ${error.message}\n`);
    process.exitCode = EXIT.USAGE;
  } else if (error && typeof error === "object" && "code" in error && ["ENOENT", "EACCES", "EPERM", "EISDIR"].includes(String((error as NodeJS.ErrnoException).code))) {
    process.stderr.write(`io error: ${String((error as { message?: unknown }).message ?? error)}\n`);
    process.exitCode = EXIT.IO;
  } else {
    process.stderr.write(`internal error: ${(error as Error).stack ?? String(error)}\n`);
    process.exitCode = EXIT.INTERNAL;
  }
}
