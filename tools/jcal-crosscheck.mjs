#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import ICAL from "ical.js";
import { convertCalendar } from "../dist/index.js";

const fixtures = [
  "ics/timezone-custom.ics", "ics/basic.ics", "ics/utc-floating.ics", "ics/all-day.ics",
  "ics/recurring.ics", "ics/recurrences-overrides.ics", "ics/rdate-exdate.ics", "ics/valarm.ics",
  "ics/dst-boundary.ics", "ics/unicode-folded-defined.ics", "ics/unknown.ics", "jcal/typed.ics",
];
const python = [".venv/Scripts/python.exe", ".venv/bin/python"].find((p) => existsSync(p))
  ?? process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
const sha = (s) => createHash("sha256").update(s).digest("hex");
const asJson = (data) => JSON.parse(JSON.stringify(data));

function run(input, to) {
  const result = convertCalendar(input, { to });
  assert.ok(result.ok, JSON.stringify(result.diagnostics));
  return result.output;
}

function collect(fixture) {
  const source = readFileSync("fixtures/" + fixture, "utf8");
  const generated = JSON.parse(run(source, "jcal"));
  assert.equal(generated.length, 1);
  const [jcal] = generated;
  const rendered = run(JSON.stringify(jcal), "ics");
  const parsed = asJson(ICAL.parse(source));
  const observations = [];
  if (fixture === "jcal/typed.ics") {
    // RFC 7265 section 3.1 requires decoding BASE64 on non-binary properties.
    const desc = parsed[2][0][1].find(([name]) => name === "description");
    if (desc[1].encoding === "BASE64") {
      observations.push("ical.js kept base64 on TEXT. Applied RFC 7265 section 3.1 to the reference value.");
      desc[3] = Buffer.from(desc[3], "base64").toString("utf8");
      delete desc[1].encoding;
    }
  }
  assert.deepEqual(jcal, parsed, fixture + " ICS to jCal");
  assert.deepEqual(asJson(ICAL.parse(rendered)), parsed, fixture + " jCal to ICS");
  assert.deepEqual(asJson(ICAL.parse(ICAL.stringify(asJson(jcal)))), parsed, fixture + " independent jCal reader");
  return { fixture, source, rendered, jcal, observations };
}

const cases = fixtures.map(collect);
const reference = spawnSync(python, ["-X", "utf8", "tools/jcal_crosscheck.py"], {
  encoding: "utf8", input: JSON.stringify(cases), timeout: 120_000,
});
if (reference.error) throw reference.error;
assert.equal(reference.status, 0, reference.stderr);
const independent = JSON.parse(reference.stdout);
const report = {
  icalJs: JSON.parse(readFileSync("node_modules/ical.js/package.json", "utf8")).version,
  pythonIcalendar: independent.version,
  fixtures: cases.map(({ fixture, source, rendered, jcal, observations }, i) => {
    const python = independent.results[i];
    assert.equal(python.fixture, fixture);
    return { fixture, sourceSha256: sha(source), jcalSha256: sha(JSON.stringify(jcal)),
      renderedSha256: sha(rendered), observations, python };
  }),
};
mkdirSync("test-results", { recursive: true });
writeFileSync("test-results/jcal-crosscheck.json", JSON.stringify(report, null, 2) + "\n");
for (const { fixture, observations, python } of report.fixtures) {
  for (const note of [...observations, ...python.observations]) console.warn(fixture, note);
  for (const comparison of ["sourceVsRendered", "jcalVsRendered", "jcalVsSource"]) {
    const diff = python[comparison];
    if (diff.length) console.warn(fixture, "Python icalendar", comparison, diff);
    const observed = [];
    if (fixture === "ics/timezone-custom.ics" && comparison !== "sourceVsRendered") {
      observed.push("3.DTSTART", "3.DTEND");
    }
    if (fixture === "jcal/typed.ics") {
      if (comparison !== "jcalVsRendered") observed.push("1.DESCRIPTION");
      if (comparison !== "sourceVsRendered") observed.push("1.RESOURCES");
    }
    assert.deepEqual(diff.filter((key) => !observed.includes(key)), [], fixture + " unexpected " + comparison);
  }
}
console.log(JSON.stringify({
  fixtures: cases.length, icalJs: report.icalJs, pythonIcalendar: report.pythonIcalendar,
  observedDifferences: report.fixtures.filter((x) => x.observations.length || x.python.observations.length).map((x) => x.fixture),
}));
