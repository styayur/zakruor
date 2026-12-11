#!/usr/bin/env node
/** Audits every locked dependency's declared license against an allowlist. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ALLOWED = new Set([
  "MIT",
  "ISC",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "BlueOak-1.0.0",
  "CC0-1.0",
  "Unlicense",
  "Python-2.0",
  "MPL-2.0",
  "Zlib",
]);

const lock = JSON.parse(readFileSync("package.json", "utf8"));
const packages = JSON.parse(readFileSync("package-lock.json", "utf8")).packages ?? {};

function nameFromPath(path) {
  const index = path.lastIndexOf("node_modules/");
  return index === -1 ? lock.name : path.slice(index + "node_modules/".length);
}

function isAllowed(expression) {
  if (typeof expression !== "string" || expression.trim() === "") return false;
  const normalized = expression.replace(/[()]/g, " ").replace(/\s+/g, " ").trim();
  const branches = normalized.split(/\s+OR\s+/i);
  return branches.some((branch) =>
    branch
      .split(/\s+AND\s+|\s+WITH\s+/i)
      .map((token) => token.trim().replace(/\s*\+$/, ""))
      .filter(Boolean)
      .every((token) => ALLOWED.has(token)),
  );
}

const dependencies = [];
for (const [path, meta] of Object.entries(packages)) {
  if (path === "" || !path.includes("node_modules/")) continue;
  dependencies.push({
    name: meta.name ?? nameFromPath(path),
    version: meta.version ?? "unknown",
    license: meta.license ?? null,
    dev: Boolean(meta.dev),
  });
}

const disallowed = dependencies.filter((entry) => !isAllowed(entry.license));
const missing = dependencies.filter((entry) => !entry.license);
const unique = new Map(dependencies.map((entry) => [`${entry.name}@${entry.version}`, entry]));
const byLicense = {};
for (const entry of unique.values()) {
  const key = entry.license ?? "MISSING";
  byLicense[key] = (byLicense[key] ?? 0) + 1;
}

const report = {
  ok: disallowed.length === 0 && missing.length === 0,
  generatedAt: new Date().toISOString(),
  project: { name: lock.name, version: lock.version, license: lock.license },
  allowlist: [...ALLOWED].sort(),
  counts: { packages: unique.size, runtime: dependencies.filter((entry) => !entry.dev).length, dev: dependencies.filter((entry) => entry.dev).length },
  byLicense,
  disallowed,
  missing: missing.map((entry) => `${entry.name}@${entry.version}`),
};

mkdirSync("test-results", { recursive: true });
writeFileSync(join("test-results", "license-audit.json"), `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ ok: report.ok, packages: report.counts.packages, runtime: report.counts.runtime, disallowed: disallowed.length, missing: report.missing.length }, null, 2));
if (!report.ok) {
  for (const entry of disallowed) console.error(`disallowed license: ${entry.name}@${entry.version} -> ${entry.license}`);
  process.exitCode = 1;
}
