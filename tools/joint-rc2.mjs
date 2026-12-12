#!/usr/bin/env node
// RC2 joint acceptance: import a real Purqiek cross-origin capture, expand the complex
// recurrences it projected, export ICS and re-read the instances with independent readers
// (Python dateutil and ical.js). Writes evidence to docs/acceptance/rc2/evidence/.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import ICAL from "ical.js";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { importDiscoveryBundle, inspectCalendar, restoreOriginal, VERSION } from "../dist/index.js";

const { values } = parseArgs({ options: {
  bundle: { type: "string" }, fixture: { type: "string" },
} });
assert.ok(values.bundle && values.fixture, "Missing --bundle or --fixture");
const repo = fileURLToPath(new URL("../", import.meta.url));
const bundlePath = resolve(values.bundle);
const fixturePath = resolve(values.fixture);
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const read = (file) => readFileSync(file, "utf8");
const json = (file) => JSON.parse(read(file));
const python = [".venv/Scripts/python.exe", ".venv/bin/python"].map((name) => join(repo, name)).find((file) => existsSync(file))
  ?? process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");

const report = {
  provenance: "Local RC2 joint acceptance. No public release provenance inferred.",
  generatedAt: new Date().toISOString(),
  sdkVersion: VERSION,
  bundle: { path: bundlePath, sha256: sha(readFileSync(bundlePath)) },
  fixture: { path: fixturePath, sha256: sha(readFileSync(fixturePath)) },
  schema: "purqiek-discovery/1",
  references: { dateutil: null, icalJs: null },
  import: {},
  expansion: [],
  originalBytes: [],
  status: "NOT_RUN",
};

const schema = json(resolve(repo, "schemas/purqiek-discovery-1.schema.json"));
const ajv = new Ajv2020({ strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);
const fixtureBytes = readFileSync(fixturePath);

assert.ok(validate(json(bundlePath)), ajv.errorsText(validate.errors));
const bundleText = read(bundlePath);
const bundle = JSON.parse(bundleText);

const blocked = importDiscoveryBundle(bundleText);
assert.equal(blocked.status, "BLOCKED");
assert.equal(blocked.ok, false);
assert.ok(blocked.diagnostics.some((d) => d.code === "BUNDLE_LOSSY_BLOCKED"));
report.import.defaultBlocked = { status: blocked.status, codes: blocked.diagnostics.map((d) => d.code) };

const accepted = importDiscoveryBundle(bundleText, { allowLossy: true, dtstamp: "20260101T000000Z" });
assert.equal(accepted.ok, true);
assert.equal(accepted.status, "LOSSY");
assert.ok(accepted.ics, "import produced no ICS");
assert.equal(accepted.ics.included.length, 2);
assert.equal(accepted.ics.excluded.length, 1);
assert.equal(accepted.ics.excluded[0].code, "MISSING_START");
report.import.authorized = {
  status: accepted.status,
  eventCount: accepted.ics.eventCount,
  included: accepted.ics.included,
  excluded: accepted.ics.excluded,
  icsSha256: accepted.ics.sha256,
};
// The cross-origin resource is captured (read, current version) but its events were never
// projected: exactly one placeholder candidate is excluded. The same-origin calendar supplies
// the two complex-recurrence candidates.
const parsed = bundle.resources.find((resource) => resource.contentAccess === "parsed");
const readOnly = bundle.resources.find((resource) => resource.contentAccess === "read");
assert.ok(parsed && readOnly, "expected one parsed and one read resource");
assert.ok(parsed.detectionMethod !== readOnly.detectionMethod || parsed.id !== readOnly.id);
assert.ok(!(readOnly.diagnosticCodes ?? []).includes("CROSS_ORIGIN_NOT_FETCHED"));
report.import.resources = {
  parsedResource: { id: parsed.id, contentAccess: parsed.contentAccess, events: bundle.eventCandidates.filter((c) => c.resourceId === parsed.id && c.start).length },
  crossOriginResource: {
    id: readOnly.id,
    contentAccess: readOnly.contentAccess,
    candidateCount: bundle.eventCandidates.filter((c) => c.resourceId === readOnly.id).length,
    placeholderOnly: bundle.eventCandidates.filter((c) => c.resourceId === readOnly.id).every((c) => !c.start && c.warnings.includes("resource-not-read")),
  },
};

for (const line of ["RRULE:FREQ=MONTHLY;BYDAY=MO;COUNT=3", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=MO;COUNT=4"]) {
  assert.ok(accepted.ics.text.includes(line), `imported ICS missing ${line}`);
}

// Expand the imported calendar with the SDK and collect instances per UID.
const inspection = inspectCalendar(accepted.ics.text, { maxInstances: 64 });
assert.equal(inspection.events.length, 2);
const sdkInstances = new Map();
for (const event of inspection.events) {
  assert.ok(event.recurrence?.expandable, `not expandable: ${event.uid} (${event.recurrence?.reason ?? ""})`);
  assert.equal(event.recurrence.truncated, false);
  sdkInstances.set(event.uid, event.recurrence.instances.map((instance) => instance.start.value));
}

// Independent readers operate on the same DTSTART + RRULE that Purqiek captured.
const entries = bundle.eventCandidates.filter((candidate) => candidate.start).map((candidate) => {
  const rrule = (candidate.fields?.icalProperties ?? []).find((line) => line.startsWith("RRULE:"))?.slice(6);
  assert.ok(rrule, "candidate carries no RRULE");
  return { id: candidate.uid ?? candidate.id, dtstart: candidate.start.value.replace(/[-:]/g, ""), rrule };
});
assert.equal(entries.length, 2);

const dateutilProbe = spawnSync(python, ["-X", "utf8", join(repo, "tools/recurrence_crosscheck.py")], {
  input: JSON.stringify(entries), encoding: "utf8", timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
});
assert.equal(dateutilProbe.status, 0, dateutilProbe.stderr);
const dateutil = JSON.parse(dateutilProbe.stdout);
report.references.dateutil = dateutil.dateutil;
report.references.icalJs = JSON.parse(read(join(repo, "node_modules/ical.js/package.json"))).version;

function icalJsInstances(entry) {
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Zakruor//joint-rc2//EN",
    "BEGIN:VEVENT", `UID:${entry.id}`, "DTSTAMP:20260101T000000Z",
    `DTSTART:${entry.dtstart}`, `RRULE:${entry.rrule}`, `SUMMARY:${entry.id}`,
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n") + "\r\n";
  const event = new ICAL.Event(new ICAL.Component(ICAL.parse(ics)).getFirstSubcomponent("vevent"));
  const iterator = event.iterator();
  const instances = [];
  for (let index = 0; index < 64; index += 1) {
    const next = iterator.next();
    if (!next) break;
    instances.push(next.toICALString());
  }
  return instances;
}

for (const entry of entries) {
  const expected = {
    dateutil: dateutil.cases[entry.id]?.error ? { error: dateutil.cases[entry.id].error } : { instances: dateutil.cases[entry.id]?.instances ?? [] },
    icalJs: { instances: icalJsInstances(entry) },
  };
  const actual = sdkInstances.get(entry.id);
  assert.ok(actual, `no SDK expansion for ${entry.id}`);
  const differences = [];
  for (const [reader, result] of Object.entries(expected)) {
    if (result.error) {
      differences.push({ reader, kind: "error", other: result.error });
      continue;
    }
    const limit = Math.max(actual.length, result.instances.length);
    for (let index = 0; index < limit; index += 1) {
      if (actual[index] === result.instances[index]) continue;
      differences.push({ reader, index, kind: actual[index] === undefined ? "extra" : result.instances[index] === undefined ? "missing" : "value", zakruor: actual[index] ?? null, other: result.instances[index] ?? null });
    }
  }
  assert.equal(differences.length, 0, JSON.stringify({ id: entry.id, differences }));
  report.expansion.push({ id: entry.id, dtstart: entry.dtstart, rrule: entry.rrule, total: actual.length, instances: actual, readers: { dateutil: expected.dateutil.instances, icalJs: expected.icalJs.instances }, differences });
}

// Original bytes: every current capture round-trips; the complex fixture and the cross-origin
// response are both recovered exactly.
for (const original of bundle.originals) {
  const bytes = Buffer.from(original.data, "base64");
  assert.equal(sha(bytes), original.sha256);
  assert.equal(bytes.length, original.size);
  const recovered = restoreOriginal(bytes);
  assert.equal(recovered.ok, true);
  assert.equal(recovered.sha256, original.sha256);
  report.originalBytes.push({
    resourceId: original.resourceId, captureKind: original.captureKind, sha256: original.sha256, size: original.size,
    recovery: "EXACT", matchesFixture: sha(bytes) === sha(fixtureBytes),
  });
}
assert.equal(report.originalBytes.length, 2);
assert.ok(report.originalBytes.every((item) => item.captureKind === "http-response"));
assert.ok(report.originalBytes.filter((item) => item.matchesFixture).length === 1);

report.status = "PASS";
const evidence = "docs/acceptance/rc2/evidence/joint-acceptance.json";
mkdirSync(dirname(resolve(repo, evidence)), { recursive: true });
writeFileSync(resolve(repo, evidence), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({
  status: report.status,
  bundleSha256: report.bundle.sha256,
  sdkVersion: report.sdkVersion,
  expansion: report.expansion.map((row) => ({ id: row.id, total: row.total, instances: row.instances })),
  originalBytes: report.originalBytes,
  dateutil: report.references.dateutil,
  icalJs: report.references.icalJs,
  evidence,
}, null, 2));