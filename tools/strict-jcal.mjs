#!/usr/bin/env node
// Run with --sdk <installed node_modules/zakruor/dist/index.js> after installing Python icalendar.
// A nonzero exit on any raw reader disagreement is intentional. No equivalence rules or allowlists apply.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import ICAL from "ical.js";

const { values } = parseArgs({ options: { sdk: { type: "string" } } });
if (!values.sdk) throw new Error("Specify --sdk pointing to an installed SDK entry point.");
const sdk = realpathSync(values.sdk);
if (!/[\\/]node_modules[\\/]zakruor[\\/]dist[\\/]index\.js$/.test(sdk)) throw new Error("Expected an installed SDK.");
const { convertCalendar, VERSION } = await import(pathToFileURL(sdk).href);
const read = (name) => readFileSync(name, "utf8");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const installed = JSON.parse(read(resolve(dirname(sdk), "../package.json")));
if (installed.name !== "zakruor" || installed.version !== VERSION) throw new Error("Installed SDK metadata differs.");
const files = [
  "ics/timezone-custom.ics", "ics/basic.ics", "ics/utc-floating.ics", "ics/all-day.ics",
  "ics/recurring.ics", "ics/recurrences-overrides.ics", "ics/rdate-exdate.ics", "ics/valarm.ics",
  "ics/dst-boundary.ics", "ics/unicode-folded-defined.ics", "ics/unknown.ics", "jcal/typed.ics",
];
const python = [".venv/Scripts/python.exe", ".venv/bin/python"].find((p) => existsSync(p))
  ?? process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");

const probe = String.raw`
import json, sys, platform
import icalendar
from icalendar import Calendar

def attempt(fn):
    try:
        return {"json": fn().to_json()}
    except Exception as exc:
        return {"error": type(exc).__name__}

case = json.load(sys.stdin)
# A fresh process per fixture avoids cross-case timezone registration.
jcal = attempt(lambda: Calendar.from_jcal(case["component"]))
source = attempt(lambda: Calendar.from_ical(case["source"]))
rendered = attempt(lambda: Calendar.from_ical(case["rendered"]))
print(json.dumps({"python": platform.python_version(), "version": icalendar.__version__,
                  "jcal": jcal, "source": source, "rendered": rendered}))
`;

function differences(left, right, path = "") {
  if (left === right) return [];
  if (left === undefined) return [{ path, missing: "left", right }];
  if (right === undefined) return [{ path, left, missing: "right" }];
  if (!left || !right || typeof left !== "object" || typeof right !== "object" || Array.isArray(left) !== Array.isArray(right)) {
    return [{ path, left, right }];
  }
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].flatMap((key) => {
    const part = key.replaceAll("~", "~0").replaceAll("/", "~1");
    return differences(Object.hasOwn(left, key) ? left[key] : undefined, Object.hasOwn(right, key) ? right[key] : undefined, path + "/" + part);
  });
}

function compare(left, right) {
  if (left.error || right.error) return { status: "ERROR", leftError: left.error, rightError: right.error };
  const diff = differences(JSON.parse(left.json), JSON.parse(right.json));
  return { status: diff.length ? "MISMATCH" : "MATCH", differences: diff };
}

function attempt(fn) {
  try { return { json: JSON.stringify(fn()) }; }
  catch (error) { return { error: error.name }; }
}

const report = {
  scope: "Installed local SDK and repository fixtures. Independent ICS and jCal readers. No public asset provenance.",
  comparison: "Exact JSON values including array order and scalar types. Object key order and JSON whitespace do not affect equality. Raw reader JSON strings and hashes are retained. SDK emits a stream. Each reader receives its sole component without any value edits.",
  versions: { node: process.version, zakruor: VERSION, icalJs: JSON.parse(read("node_modules/ical.js/package.json")).version },
  installedEntrySha256: hash(readFileSync(sdk)),
  cases: [],
};
for (const file of files) {
  const source = read(join("fixtures", file));
  const forward = convertCalendar(source, { to: "jcal" });
  const stream = forward.ok ? JSON.parse(forward.output) : null;
  const back = forward.ok ? convertCalendar(forward.output, { to: "ics" }) : null;
  const row = { file, sourceSha256: hash(source), forwardStatus: forward.status, reverseStatus: back?.status };
  report.cases.push(row);
  if (!back?.ok || !Array.isArray(stream) || stream.length !== 1) {
    row.status = "ERROR";
    row.diagnostics = [...forward.diagnostics, ...back?.diagnostics ?? []].map((d) => d.code);
    continue;
  }
  const [component] = stream;
  const rendered = back.output;
  row.sdkStreamSha256 = hash(forward.output);
  row.sdkIcsSha256 = hash(rendered);
  const child = spawnSync(python, ["-X", "utf8", "-c", probe], {
    encoding: "utf8", input: JSON.stringify({ source, rendered, component }), timeout: 90_000,
  });
  if (child.status !== 0) throw new Error("Python reader unavailable or interrupted.");
  const py = JSON.parse(child.stdout);
  report.versions.python = py.python;
  report.versions.icalendar = py.version;
  const readers = {
    sdkJcal: { json: JSON.stringify(component) },
    icalJsSource: attempt(() => ICAL.parse(source)),
    icalJsRendered: attempt(() => ICAL.parse(rendered)),
    icalJsJcal: attempt(() => ICAL.parse(ICAL.stringify(component))),
    pythonSource: py.source, pythonRendered: py.rendered, pythonJcal: py.jcal,
  };
  for (const result of Object.values(readers)) if (result.json) result.sha256 = hash(result.json);
  row.readers = readers;
  row.comparisons = {};
  for (const [left, right] of [
    ["sdkJcal", "icalJsSource"], ["sdkJcal", "pythonSource"], ["icalJsSource", "pythonSource"],
    ["sdkJcal", "icalJsJcal"], ["sdkJcal", "pythonJcal"],
    ["icalJsSource", "icalJsRendered"], ["pythonSource", "pythonRendered"],
    ["icalJsJcal", "icalJsRendered"], ["pythonJcal", "pythonRendered"],
  ]) {
    row.comparisons[left + "/" + right] = compare(readers[left], readers[right]);
  }
  row.failedComparisons = Object.keys(row.comparisons).filter((k) => row.comparisons[k].status !== "MATCH");
  row.status = row.failedComparisons.length ? "MISMATCH" : "MATCH";
  console.log(file, row.status, row.failedComparisons.join(", "));
}
report.nonMatchingCases = report.cases.filter((item) => item.status !== "MATCH").map((item) => item.file);
report.status = report.nonMatchingCases.length ? "FAILED" : "PASS";
mkdirSync("test-results", { recursive: true });
writeFileSync("test-results/strict-jcal.json", JSON.stringify(report, null, 2) + "\n");
if (report.nonMatchingCases.length) process.exitCode = 1;
