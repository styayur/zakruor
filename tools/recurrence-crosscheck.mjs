// Independent recurrence verification. Every rule in fixtures/recurrence/rules.json is expanded by the
// SDK, by Python dateutil and by ical.js, then compared instance by instance. A difference that no verdict
// in tools/recurrence-verdicts.mjs explains fails the tool; no difference is silently ignored.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { checkEvidence, sdkPath, sdkUrl } from "./reader-gate.mjs";
import ICAL from "ical.js";
import { CATEGORIES, VERDICTS } from "./recurrence-verdicts.mjs";

const { VERSION } = await import(sdkUrl);
const { parseRaw } = await import(new URL("document/raw.js", sdkUrl));
const { inspectParsed } = await import(new URL("interchange/inspect.js", sdkUrl));
const LIMIT = 64;
const sha = (value) => createHash("sha256").update(value).digest("hex");
const python = [".venv/Scripts/python.exe", ".venv/bin/python"].find((path) => existsSync(path))
  ?? process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");

function calendar(entry) {
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Zakruor//recurrence-crosscheck//EN",
    "BEGIN:VEVENT", "UID:" + entry.id + "@example.com", "DTSTAMP:20240101T000000Z",
    "DTSTART:" + entry.dtstart, "RRULE:" + entry.rrule, ...(entry.extra ?? []),
    "SUMMARY:" + entry.id, "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n") + "\r\n";
}

function zakruorInstances(ics) {
  const raw = parseRaw(ics);
  if (!raw.document) return { error: "PARSE_FAILED" };
  const inspection = inspectParsed(raw.document, [...raw.diagnostics], { maxInstances: LIMIT, instancePreview: LIMIT });
  const recurrence = inspection.events[0]?.recurrence;
  if (!recurrence) return { error: "NO_RECURRENCE" };
  if (!recurrence.expandable) return { error: recurrence.reason ?? "NOT_EXPANDABLE" };
  return { instances: recurrence.instances.map((instance) => instance.start.value), truncated: recurrence.truncated };
}

function icalJsInstances(ics) {
  try {
    const event = new ICAL.Event(new ICAL.Component(ICAL.parse(ics)).getFirstSubcomponent("vevent"));
    const iterator = event.iterator();
    const instances = [];
    for (let index = 0; index < LIMIT; index++) {
      const next = iterator.next();
      if (!next) break;
      instances.push(next.toICALString());
    }
    return { instances };
  } catch (error) {
    return { error: error.name };
  }
}

// RDATE and EXDATE are not part of an RRULE iterator. The harness applies them to the reader result.
function project(values, extra = []) {
  const added = new Set(), removed = new Set();
  for (const line of extra) {
    const [name, tail] = line.split(":");
    for (const value of (tail ?? "").split(",")) (name === "RDATE" ? added : removed).add(value);
  }
  return [...new Set([...values.filter((value) => !removed.has(value)), ...added])].sort();
}

function compare(expected, actual) {
  const differences = [];
  for (let index = 0; index < Math.max(expected.length, actual.length); index++) {
    const left = expected[index], right = actual[index];
    if (left === right) continue;
    differences.push({
      index,
      kind: left === undefined ? "extra" : right === undefined ? "missing" : "value",
      zakruor: left ?? null,
      other: right ?? null,
    });
  }
  return differences;
}

const matches = (pattern, value) =>
  pattern === undefined || (pattern instanceof RegExp ? pattern.test(value) : pattern === value);

function classify(entry) {
  return VERDICTS.find((verdict) =>
    matches(verdict.case, entry.case) && matches(verdict.reader, entry.reader) &&
    matches(verdict.kind, entry.kind) && matches(verdict.value, entry.other));
}

const rules = JSON.parse(readFileSync("fixtures/recurrence/rules.json", "utf8"));
const probe = spawnSync(python, ["-X", "utf8", "tools/recurrence_crosscheck.py"], {
  input: JSON.stringify(rules.map(({ id, dtstart, rrule }) => ({ id, dtstart, rrule }))),
  encoding: "utf8", timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
});
if (probe.status !== 0) throw new Error(`dateutil reader failed: ${probe.stderr}`);
const dateutil = JSON.parse(probe.stdout);

const report = {
  purpose: "Compare Zakruor recurrence expansion against Python dateutil and ical.js, instance by instance.",
  versions: {
    node: process.version, zakruor: VERSION, dateutil: dateutil.dateutil,
    icalJs: JSON.parse(readFileSync("node_modules/ical.js/package.json", "utf8")).version,
  },
  sdkEntrySha256: sha(readFileSync(sdkPath)),
  verdictsSha256: sha(readFileSync("tools/recurrence-verdicts.mjs")),
  rulesSha256: sha(readFileSync("fixtures/recurrence/rules.json")),
  categories: CATEGORIES,
  cases: [],
};

for (const entry of rules) {
  const ics = calendar(entry);
  const zakruor = zakruorInstances(ics);
  const readers = {
    dateutil: dateutil.cases[entry.id]?.error
      ? { error: dateutil.cases[entry.id].error }
      : { instances: project(dateutil.cases[entry.id]?.instances ?? [], entry.extra) },
    icalJs: (() => {
      const result = icalJsInstances(ics);
      return result.error ? result : { instances: project(result.instances, entry.extra) };
    })(),
  };
  const row = { id: entry.id, dtstart: entry.dtstart, rrule: entry.rrule, extra: entry.extra ?? [], note: entry.note, zakruor, readers, differences: [] };
  if (zakruor.instances) {
    for (const [reader, result] of Object.entries(readers)) {
      if (result.error) {
        row.differences.push({ case: entry.id, reader, kind: "error", index: -1, zakruor: null, other: result.error });
        continue;
      }
      for (const difference of compare(zakruor.instances, result.instances)) {
        row.differences.push({ case: entry.id, reader, ...difference });
      }
    }
  }
  for (const difference of row.differences) {
    const verdict = classify(difference);
    difference.verdict = verdict?.id ?? null;
    difference.category = verdict?.category ?? null;
    difference.rfc = verdict?.rfc ?? null;
    difference.reason = verdict?.reason ?? null;
  }
  row.unclassified = row.differences.filter((difference) => !difference.category).length;
  row.status = !zakruor.instances ? "NOT_EXPANDED" : row.unclassified ? "UNCLASSIFIED" : "ADJUDICATED";
  for (const difference of row.differences.filter((entry2) => !entry2.category)) {
    console.log("  UNCLASSIFIED", difference.case, difference.reader, difference.kind, difference.index,
      JSON.stringify(difference.zakruor), JSON.stringify(difference.other));
  }
  console.log(entry.id, row.status, `${row.differences.length} differences`, `${row.unclassified} unclassified`);
  report.cases.push(row);
}

report.totals = {
  cases: report.cases.length,
  differences: report.cases.reduce((sum, row) => sum + row.differences.length, 0),
  unclassified: report.cases.reduce((sum, row) => sum + row.unclassified, 0),
  notExpanded: report.cases.filter((row) => row.status === "NOT_EXPANDED").length,
};
report.byCategory = Object.fromEntries(CATEGORIES.map((category) => [
  category,
  report.cases.flatMap((row) => row.differences).filter((entry) => entry.category === category).length,
]));
report.byVerdict = Object.fromEntries(VERDICTS.map((verdict) => [
  verdict.id,
  report.cases.flatMap((row) => row.differences).filter((entry) => entry.verdict === verdict.id).length,
]));
report.status = checkEvidence(report, "recurrence-crosscheck");
if (report.reviewRequired.length) console.error(report.reviewRequired);
const evidence = "test-results/recurrence-crosscheck.json";
mkdirSync("test-results", { recursive: true });
writeFileSync(evidence, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ status: report.status, ...report.totals, byCategory: report.byCategory, byVerdict: report.byVerdict }));
console.log(JSON.stringify({ evidence, sha256: sha(readFileSync(evidence)) }));
if (report.status !== "PASS") process.exitCode = 1;
