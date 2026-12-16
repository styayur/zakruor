// Z-13 adjudication. Every raw difference between the SDK and an independent
// reader must carry a category, an RFC clause and a reason from tools/z13-verdicts.mjs.
// An unclassified difference fails the tool; no difference is silently ignored.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { delimiter, join } from "node:path";
import { checkEvidence, sdkPath, sdkUrl } from "./reader-gate.mjs";
import ICAL from "ical.js";
import { VERDICTS, CATEGORIES } from "./z13-verdicts.mjs";

const { VERSION, convertCalendar } = await import(sdkUrl);
const FIXTURES = [
  "ics/timezone-custom.ics", "ics/basic.ics", "ics/utc-floating.ics", "ics/all-day.ics",
  "ics/recurring.ics", "ics/recurrences-overrides.ics", "ics/rdate-exdate.ics", "ics/valarm.ics",
  "ics/dst-boundary.ics", "ics/unicode-folded-defined.ics", "ics/unknown.ics", "jcal/typed.ics",
  "ics/recurrence-complex.ics", "ics/range-thisandfuture.ics",
];
const sha = (value) => createHash("sha256").update(value).digest("hex");
const python = [".venv/Scripts/python.exe", ".venv/bin/python"].find((p) => existsSync(p))
  ?? process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");

// jCal is read before any ICS so a timezone registered by an earlier ICS read cannot mask a difference.
const PYTHON_PROBE = String.raw`
import json, sys
import icalendar
from icalendar import Calendar

def attempt(fn):
    try:
        return {"json": fn().to_json()}
    except Exception as exc:
        return {"error": type(exc).__name__}

case = json.load(sys.stdin)
print(json.dumps({
    "version": icalendar.__version__,
    "jcal": attempt(lambda: Calendar.from_jcal(case["component"])),
    "source": attempt(lambda: Calendar.from_ical(case["source"])),
    "rendered": attempt(lambda: Calendar.from_ical(case["rendered"])),
}))
`;

const JAVA_PROBE = String.raw`
import biweekly.ICalendar;
import biweekly.io.StreamReader;
import biweekly.io.json.JCalReader;
import biweekly.io.text.ICalReader;
import com.fasterxml.jackson.core.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

class IndependentReader {
    public static void main(String[] args) throws Exception {
        var input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        try (JsonGenerator output = new JsonFactory().createGenerator(System.out)) {
            output.writeStartArray();
            String line;
            while ((line = input.readLine()) != null) {
                String source = new String(Base64.getDecoder().decode(line.substring(1)), StandardCharsets.UTF_8);
                output.writeStartObject();
                try (StreamReader reader = line.startsWith("J") ? new JCalReader(source) : new ICalReader(source)) {
                    ICalendar calendar = reader.readNext();
                    if (calendar == null) throw new IOException("Missing calendar");
                    output.writeNumberField("events", calendar.getEvents().size());
                    output.writeArrayFieldStart("warnings");
                    for (var warning : reader.getWarnings()) output.writeString(warning.toString());
                    output.writeEndArray();
                    output.writeStringField("json", calendar.writeJson());
                } catch (Exception ex) {
                    output.writeStringField("error", ex.getClass().getName());
                }
                output.writeEndObject();
            }
            output.writeEndArray();
        }
    }
}
`;

const JAR = [
  ["biweekly-0.6.8.jar", "4077af25a5f932a609fe6a369082c3c383189e8a73b111bcdb3b1e03da635ffb"],
  ["vinnie-2.0.2.jar", "f75c47679f85d8bb2a8508338c77fbe4d75520e551c3b93fde5cf93f7c5e59c4"],
  ["jackson-core-2.23.0.jar", "449798beb4c4ec26de9cc25b39ca2198036883fb905ca968cbef7136d19a25d9"],
];

function differences(left, right, path = "") {
  if (left === right) return [];
  if (left === undefined) return [{ path, missing: "left", right }];
  if (right === undefined) return [{ path, missing: "right", left }];
  if (!left || !right || typeof left !== "object" || typeof right !== "object" || Array.isArray(left) !== Array.isArray(right)) {
    return [{ path, left, right }];
  }
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].flatMap((key) => {
    const part = key.replaceAll("~", "~0").replaceAll("/", "~1");
    return differences(Object.hasOwn(left, key) ? left[key] : undefined, Object.hasOwn(right, key) ? right[key] : undefined, path + "/" + part);
  });
}

function attempt(fn) {
  try { return { json: JSON.stringify(fn()) }; }
  catch (error) { return { error: error.name }; }
}

function run(tool, args, stdin = "") {
  const result = spawnSync(tool, args, { input: stdin, encoding: "utf8", timeout: 120_000, maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  return result;
}

function compileJava() {
  mkdirSync("test-results", { recursive: true });
  const dir = mkdtempSync("test-results/z13-reader-");
  const classpath = [dir];
  for (const [name, digest] of JAR) {
    const source = join("test-results", "biweekly", name);
    if (!existsSync(source)) throw new Error(`Missing ${name}. Stage the pinned jars as shown in the CI workflow.`);
    const bytes = readFileSync(source);
    if (sha(bytes) !== digest) throw new Error(`Digest mismatch for ${name}.`);
    const file = join(dir, name);
    writeFileSync(file, bytes, { flag: "wx" });
    classpath.push(file);
  }
  writeFileSync(join(dir, "IndependentReader.java"), JAVA_PROBE);
  const cp = classpath.join(delimiter);
  const compiled = run("javac", ["-proc:none", "-cp", cp, "-d", dir, join(dir, "IndependentReader.java")]);
  if (compiled.status !== 0) throw new Error(`javac failed: ${compiled.stderr}`);
  return { dir, cp };
}

const matches = (pattern, value) =>
  pattern === undefined || (pattern instanceof RegExp ? pattern.test(value) : pattern === value);

function classify(entry) {
  return VERDICTS.find((verdict) =>
    matches(verdict.fixture, entry.fixture) && matches(verdict.pair, entry.pair) && verdict.path.test(entry.path));
}

const java = compileJava();
const report = {
  purpose: "Adjudicate every raw difference between the SDK and three independent readers.",
  versions: { node: process.version, zakruor: VERSION, icalJs: JSON.parse(readFileSync("node_modules/ical.js/package.json", "utf8")).version },
  sdkEntrySha256: sha(readFileSync(sdkPath)),
  verdictsSha256: sha(readFileSync("tools/z13-verdicts.mjs")),
  categories: CATEGORIES,
  cases: [],
};

for (const file of FIXTURES) {
  const source = readFileSync(join("fixtures", file), "utf8");
  const forward = convertCalendar(source, { to: "jcal" });
  const stream = forward.ok ? JSON.parse(forward.output) : null;
  const back = forward.ok ? convertCalendar(forward.output, { to: "ics" }) : null;
  const row = { file, sourceSha256: sha(source), forwardStatus: forward.status, reverseStatus: back?.status };
  report.cases.push(row);
  if (!back?.ok || !Array.isArray(stream) || stream.length !== 1) {
    row.status = "ERROR";
    continue;
  }
  const [component] = stream;
  const rendered = back.output;
  row.sdkJcalSha256 = sha(forward.output);
  row.sdkIcsSha256 = sha(rendered);

  const child = run(python, ["-X", "utf8", "-c", PYTHON_PROBE], JSON.stringify({ source, rendered, component }));
  if (child.status !== 0) throw new Error(`Python reader failed for ${file}: ${child.stderr}`);
  const py = JSON.parse(child.stdout);
  report.versions.python = py.version;

  const lines = ["J" + Buffer.from(JSON.stringify(component)).toString("base64"), "I" + Buffer.from(source, "utf8").toString("base64")];
  const javaOut = run("java", ["-Xmx128m", "-Duser.timezone=UTC", "-Duser.language=en", "-cp", java.cp, "IndependentReader"], lines.join("\n") + "\n");
  if (javaOut.status !== 0) throw new Error(`Java reader failed for ${file}: ${javaOut.stderr}`);
  const [javaJcal, javaIcs] = JSON.parse(javaOut.stdout);

  const readers = {
    sdkJcal: { json: JSON.stringify(component) },
    icalJsSource: attempt(() => ICAL.parse(source)),
    icalJsRendered: attempt(() => ICAL.parse(rendered)),
    icalJsJcal: attempt(() => ICAL.parse(ICAL.stringify(component))),
    pythonJcal: py.jcal, pythonSource: py.source, pythonRendered: py.rendered,
    javaJcal: javaJcal.error ? { error: javaJcal.error } : { json: javaJcal.json },
    javaIcs: javaIcs.error ? { error: javaIcs.error } : { json: javaIcs.json },
  };
  for (const result of Object.values(readers)) if (result.json) result.sha256 = sha(result.json);
  row.readers = readers;
  row.javaWarnings = { jcal: javaJcal.warnings ?? [], ics: javaIcs.warnings ?? [] };

  row.differences = [];
  for (const [left, right] of [
    ["sdkJcal", "icalJsSource"], ["sdkJcal", "pythonSource"], ["icalJsSource", "pythonSource"],
    ["sdkJcal", "icalJsJcal"], ["sdkJcal", "pythonJcal"],
    ["icalJsSource", "icalJsRendered"], ["pythonSource", "pythonRendered"],
    ["icalJsJcal", "icalJsRendered"], ["pythonJcal", "pythonRendered"],
    ["sdkJcal", "javaJcal"], ["javaJcal", "javaIcs"],
  ]) {
    const a = readers[left], b = readers[right];
    const pair = left + "/" + right;
    if (a.error || b.error) {
      row.differences.push({ fixture: file, pair, path: "$", left: a.error ?? a.json?.slice(0, 0), right: b.error, kind: "ERROR" });
      continue;
    }
    for (const difference of differences(JSON.parse(a.json), JSON.parse(b.json))) {
      row.differences.push({ fixture: file, pair, ...difference });
    }
  }
  for (const entry of row.differences) {
    const verdict = classify(entry);
    entry.verdict = verdict?.id ?? null;
    entry.category = verdict?.category ?? null;
    entry.rfc = verdict?.rfc ?? null;
    entry.reason = verdict?.reason ?? null;
  }
  row.unclassified = row.differences.filter((entry) => !entry.category).length;
  row.status = row.unclassified ? "UNCLASSIFIED" : "ADJUDICATED";
  for (const entry of row.differences.filter((difference) => !difference.category)) {
    console.log("  UNCLASSIFIED", entry.pair, entry.path, JSON.stringify(entry.left), JSON.stringify(entry.right));
  }
  console.log(file, row.status, `${row.differences.length} differences`, `${row.unclassified} unclassified`);
}

report.totals = {
  differences: report.cases.reduce((sum, row) => sum + (row.differences?.length ?? 0), 0),
  unclassified: report.cases.reduce((sum, row) => sum + (row.unclassified ?? 0), 0),
};
report.byCategory = Object.fromEntries(CATEGORIES.map((category) => [
  category,
  report.cases.flatMap((row) => row.differences ?? []).filter((entry) => entry.category === category).length,
]));
report.byVerdict = Object.fromEntries(VERDICTS.map((verdict) => [
  verdict.id,
  report.cases.flatMap((row) => row.differences ?? []).filter((entry) => entry.verdict === verdict.id).length,
]));
report.status = checkEvidence(report, "z13-adjudication");
if (report.reviewRequired.length) console.error(report.reviewRequired);
const evidence = "test-results/z13-adjudication.json";
mkdirSync("test-results", { recursive: true });
writeFileSync(evidence, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ status: report.status, ...report.totals, byCategory: report.byCategory }));
console.log(JSON.stringify({ evidence, sha256: sha(readFileSync(evidence)) }));
if (report.status !== "PASS") process.exitCode = 1;
