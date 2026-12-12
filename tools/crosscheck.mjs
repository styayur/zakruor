#!/usr/bin/env node
/**
 * Cross-checks Zakruor's event skeleton against Python's `icalendar` package,
 * an independent implementation. A generated bundle import is also re-parsed
 * by the Python parser.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectCalendar, importDiscoveryBundle } from "../dist/index.js";

const ICS_DIR = "fixtures/ics";
const EXCLUDED = new Set(["damaged.ics", "malicious.ics", "deep-nesting.ics"]);

function pythonBinary() {
  for (const candidate of [".venv/Scripts/python.exe", ".venv/bin/python"]) {
    if (existsSync(candidate)) return candidate;
  }
  return process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
}

function digits(value) {
  return String(value ?? "").replace(/[^0-9]/g, "");
}

function nodeSkeleton(path) {
  const bytes = new Uint8Array(readFileSync(path));
  const inspection = inspectCalendar(bytes);
  const errors = inspection.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
  return {
    file: path,
    ok: inspection.ok && errors.length === 0,
    errors: errors.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`),
    events: inspection.events.map((event) => ({
      uid: event.uid ?? "",
      summary: event.summary ?? "",
      startKind: event.start?.kind === "date" ? "date" : event.start ? "date-time" : "missing",
      start: event.start ? digits(event.start.value) : "",
      rrule: Boolean(event.rrule),
    })),
  };
}

function compareSkeletons(file, node, python) {
  const differences = [];
  if (!python.parsed) differences.push(`python parser failed: ${python.error}`);
  if (node.events.length !== python.events.length) {
    differences.push(`event count: zakruor=${node.events.length} icalendar=${python.events.length}`);
  }
  const length = Math.min(node.events.length, python.events.length);
  for (let index = 0; index < length; index += 1) {
    const left = node.events[index];
    const right = python.events[index];
    for (const key of ["uid", "summary", "startKind", "start"]) {
      const leftValue = key === "start" ? digits(left[key]) : left[key];
      const rightValue = key === "start" ? digits(right[key]) : right[key];
      if (leftValue !== rightValue) differences.push(`event[${index}].${key}: zakruor=${JSON.stringify(left[key])} icalendar=${JSON.stringify(right[key])}`);
    }
    if (left.rrule !== right.rrule) differences.push(`event[${index}].rrule presence differs`);
  }
  return { file, events: node.events.length, differences };
}

function runPython(python, files) {
  const result = spawnSync(python, ["tools/crosscheck.py", ...files], { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  if (result.error) throw new Error(`could not run ${python}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`python cross-check exited ${result.status}: ${result.stderr || result.stdout}`);
  return JSON.parse(result.stdout);
}

function bundleCheck(python) {
  const bundlePath = "fixtures/bundles/valid-bundle.json";
  const bundle = JSON.parse(readFileSync(bundlePath, "utf8"));
  const imported = importDiscoveryBundle(bundle, { allowLossy: true, dtstamp: "20260101T000000Z" });
  if (!imported.ok || !imported.ics) {
    return { file: bundlePath, differences: ["bundle import did not produce ICS"], included: 0 };
  }
  const directory = mkdtempSync(join(tmpdir(), "zakruor-crosscheck-"));
  const icsPath = join(directory, "bundle.ics");
  writeFileSync(icsPath, imported.ics.text, "utf8");
  const parsed = runPython(python, [icsPath]);
  const pythonEvents = parsed.files[0]?.events ?? [];
  const byId = new Map(imported.candidates.map((candidate) => [candidate.id, candidate.uid ?? candidate.id]));
  const expectedUids = imported.ics.included.map((id) => byId.get(id)).sort();
  const actualUids = pythonEvents.map((event) => event.uid).sort();
  const differences = [];
  if (!parsed.files[0]?.parsed) differences.push(`python parser failed: ${parsed.files[0]?.error}`);
  if (pythonEvents.length !== imported.ics.eventCount) differences.push(`event count: zakruor=${imported.ics.eventCount} icalendar=${pythonEvents.length}`);
  if (JSON.stringify(expectedUids) !== JSON.stringify(actualUids)) {
    differences.push(`UID set differs: expected ${JSON.stringify(expectedUids)} got ${JSON.stringify(actualUids)}`);
  }
  if (/\b(webcal:\/\/|token=|https?:\/\/)/i.test(imported.ics.text)) differences.push("generated ICS contains a URL");
  rmSync(directory, { recursive: true, force: true });
  return {
    file: bundlePath,
    included: imported.ics.eventCount,
    excluded: imported.ics.excluded.length,
    icsSha256: imported.ics.sha256,
    differences,
  };
}

function main() {
  const python = pythonBinary();
  const files = readdirSync(ICS_DIR)
    .filter((name) => name.endsWith(".ics") && !EXCLUDED.has(name))
    .sort()
    .map((name) => join(ICS_DIR, name));
  const pythonReport = runPython(python, files);
  const pythonByFile = new Map(pythonReport.files.map((entry) => [entry.file.replace(/\\/g, "/"), entry]));

  const fixtures = files.map((file) => {
    const node = nodeSkeleton(file);
    const pythonEntry = pythonByFile.get(file.replace(/\\/g, "/")) ?? { parsed: false, error: "missing", events: [] };
    const comparison = compareSkeletons(file, node, pythonEntry);
    // The original Unicode sample intentionally references an undefined timezone.
    // Keep the independent value comparison and require the precise refusal as well.
    if (file === join(ICS_DIR, "unicode-folded.ics")) {
      comparison.rejection = node.errors;
      if (node.ok || node.errors.length !== 1 || !node.errors[0].startsWith("TZID_WITHOUT_VTIMEZONE:")) {
        comparison.differences.push("Expected exactly one undefined timezone error.");
      }
    } else if (!node.ok) comparison.differences.unshift(...node.errors);
    return comparison;
  });

  const bundle = bundleCheck(python);
  const failures = [...fixtures.filter((entry) => entry.differences.length > 0), ...(bundle.differences.length ? [bundle] : [])];
  const report = {
    ok: failures.length === 0,
    generatedAt: new Date().toISOString(),
    zakruorVersion: JSON.parse(readFileSync("package.json", "utf8")).version,
    python: { executable: python, parser: pythonReport.parser },
    fixtures,
    bundle,
  };

  mkdirSync("test-results", { recursive: true });
  writeFileSync("test-results/crosscheck.json", `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ ok: report.ok, fixtures: fixtures.length, bundle: bundle.differences.length === 0 ? "ok" : bundle.differences, failures }, null, 2));
  return report.ok ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(`cross-check failed: ${error.message}`);
  process.exitCode = 1;
}
