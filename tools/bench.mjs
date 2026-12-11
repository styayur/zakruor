#!/usr/bin/env node
/** Measures local SDK performance on the fixed corpus and records real numbers. */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { arch, platform, release } from "node:os";
import { performance } from "node:perf_hooks";
import { convertCalendar, importDiscoveryBundle, inspectCalendar, restoreOriginal } from "../dist/index.js";

const ITERATIONS = 50;
const WARMUP = 5;

function measure(label, operation) {
  for (let index = 0; index < WARMUP; index += 1) operation();
  const samples = [];
  for (let index = 0; index < ITERATIONS; index += 1) {
    const start = performance.now();
    operation();
    samples.push(performance.now() - start);
  }
  samples.sort((left, right) => left - right);
  const percentile = (fraction) => samples[Math.min(samples.length - 1, Math.floor(fraction * samples.length))];
  return {
    label,
    iterations: ITERATIONS,
    minMs: Number(samples[0].toFixed(3)),
    medianMs: Number(percentile(0.5).toFixed(3)),
    p95Ms: Number(percentile(0.95).toFixed(3)),
    maxMs: Number(samples[samples.length - 1].toFixed(3)),
  };
}

const basic = new Uint8Array(readFileSync("fixtures/ics/basic.ics"));
const recurring = new Uint8Array(readFileSync("fixtures/ics/recurring.ics"));
const dst = new Uint8Array(readFileSync("fixtures/ics/dst-boundary.ics"));
const huge = new Uint8Array(readFileSync("fixtures/ics/huge-attendee.ics"));
const bundleText = readFileSync("fixtures/bundles/valid-bundle.json", "utf8");
const bundle = JSON.parse(bundleText);
const jcal = convertCalendar(basic, { to: "jcal" }).output;

const results = [
  measure("inspect basic", () => inspectCalendar(basic)),
  measure("inspect recurring (weekly, overrides)", () => inspectCalendar(recurring)),
  measure("inspect DST boundary", () => inspectCalendar(dst)),
  measure("inspect large attendee list", () => inspectCalendar(huge)),
  measure("convert ICS→jCal", () => convertCalendar(basic, { to: "jcal" })),
  measure("convert jCal→ICS", () => convertCalendar(jcal, { from: "jcal", to: "ics" })),
  measure("convert ICS→ICS copy", () => convertCalendar(basic, { to: "ics" })),
  measure("restore original", () => restoreOriginal(basic)),
  measure("import Discovery Bundle", () => importDiscoveryBundle(bundle, { dtstamp: "20260101T000000Z" })),
];

const memory = process.memoryUsage();
const report = {
  generatedAt: new Date().toISOString(),
  declaredBaseline: "Interactive local workbench: median conversion under 50 ms for files below 1 MB; no operation may exceed the 5 MB input limit.",
  environment: { node: process.version, platform: `${platform()} ${release()} ${arch()}`, iterations: ITERATIONS },
  inputs: {
    basicBytes: basic.byteLength,
    recurringBytes: recurring.byteLength,
    dstBytes: dst.byteLength,
    largeBytes: huge.byteLength,
    bundleBytes: Buffer.byteLength(bundleText),
    jcalBytes: Buffer.byteLength(jcal),
  },
  results,
  memory: {
    rssMiB: Number((memory.rss / 1048576).toFixed(1)),
    heapUsedMiB: Number((memory.heapUsed / 1048576).toFixed(1)),
  },
};

mkdirSync("test-results", { recursive: true });
writeFileSync("test-results/performance.json", `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify(report.results.map((entry) => ({ label: entry.label, medianMs: entry.medianMs, p95Ms: entry.p95Ms })), null, 2));
