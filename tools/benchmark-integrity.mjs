import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildSync } from "esbuild";
import assert from "node:assert/strict";
import * as current from "../dist/index.js";

const base = "4b10895ca95289784b6633cd8448a2fdc314c038";
const folder = mkdtempSync(join("test-results", "baseline-"));
const show = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 12 * 1024 * 1024 });
for (const name of show("ls-tree", "-r", "--name-only", base, "src", "schemas").trim().split("\n")) {
  if (!/^(src|schemas)\/[\w./-]+\.(ts|json)$/.test(name) || name.includes("..")) throw new Error("Unsafe source path");
  const path = join(folder, name);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, show("show", base + ":" + name));
}
const entry = join(folder, "engine.mjs");
buildSync({ entryPoints: [join(folder, "src/index.ts")], platform: "node", bundle: true, packages: "external", format: "esm", outfile: entry });
const baseline = await import(pathToFileURL(entry));
const bytes = readFileSync("fixtures/ics/basic.ics");
const large = readFileSync("fixtures/ics/huge-attendee.ics");
const source = JSON.parse(readFileSync("fixtures/bundles/valid-bundle.json"));
const model = source.eventCandidates[1];
const evidence = source.evidence[1];
source.eventCandidates = [];
source.evidence = [];
for (let i = 0; i < 3500; i++) {
  const id = i.toString(16).padStart(8, "0");
  source.eventCandidates.push({ ...model, id: "event_" + id, evidenceId: "evidence_" + id, uid: "uid-" + id });
  source.evidence.push({ ...evidence, id: "evidence_" + id, candidateId: "event_" + id });
}
const bundle = JSON.stringify(source);
const options = { dtstamp: "20260101T000000Z" };
const report = { node: process.version, base, current: show("rev-parse", "HEAD").trim(), samples: 7, bundleBytes: Buffer.byteLength(bundle), largeBytes: large.length, comparisons: [] };
for (const [name, operation] of [
  ["convertBasic", sdk => sdk.convertCalendar(bytes, { to: "jcal" }).ok],
  ["inspectAttendees", sdk => sdk.inspectCalendar(large).ok],
  ["project3500", sdk => sdk.importDiscoveryBundle(bundle, options).ics?.eventCount === 3500],
]) {
  for (const [label, sdk] of [["baseline", baseline], ["candidate", current]]) {
    assert.equal(operation(sdk), true, label + " " + name);
    const samples = [];
    for (let i = 0; i < report.samples; i++) {
      global.gc?.();
      const start = performance.now(), cpu = process.cpuUsage(), memory = process.memoryUsage().heapUsed;
      assert.equal(operation(sdk), true);
      const duration = performance.now() - start, used = process.cpuUsage(cpu);
      samples.push({ ms: +duration.toFixed(3), heapDeltaBytes: process.memoryUsage().heapUsed - memory, cpuMicros: used.user + used.system });
    }
    samples.sort((a,b) => a.ms-b.ms);
    report.comparisons.push({ name, label, median: samples[3], max: samples[6] });
  }
}
writeFileSync("test-results/bench-integrity.json", JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report));
