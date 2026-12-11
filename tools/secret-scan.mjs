#!/usr/bin/env node
/** High-signal secret pattern scan over source-controlled files. */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SKIP_DIRS = new Set([".git", "node_modules", ".venv", "dist", "dist-web", "test-results", "playwright-report", "release"]);
const PATTERNS = [
  { name: "aws-access-key", expression: /AKIA[0-9A-Z]{16}/ },
  { name: "github-token", expression: /gh[pousr]_[A-Za-z0-9]{36,}/ },
  { name: "slack-token", expression: /xox[baprs]-[0-9A-Za-z-]{10,}/ },
  { name: "private-key", expression: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "google-api-key", expression: /AIza[0-9A-Za-z_-]{35}/ },
];

const findings = [];
let scanned = 0;

function walk(directory) {
  for (const name of readdirSync(directory)) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(directory, name);
    const stats = statSync(path);
    if (stats.isDirectory()) {
      walk(path);
      continue;
    }
    if (!stats.isFile() || stats.size > 2 * 1024 * 1024) continue;
    if (/\.(png|jpg|jpeg|gif|ico|zip|tgz|woff2?|pdf)$/i.test(name)) continue;
    let text;
    try {
      text = readFileSync(path, "utf8");
    } catch {
      continue;
    }
    scanned += 1;
    for (const pattern of PATTERNS) {
      if (pattern.expression.test(text)) findings.push({ file: path.replace(/\\/g, "/"), pattern: pattern.name });
    }
  }
}

walk(".");
const report = {
  ok: findings.length === 0,
  generatedAt: new Date().toISOString(),
  scannedFiles: scanned,
  patterns: PATTERNS.map((pattern) => pattern.name),
  findings,
};
mkdirSync("test-results", { recursive: true });
writeFileSync("test-results/secret-scan.json", `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ ok: report.ok, scannedFiles: scanned, findings: findings.length }, null, 2));
if (!report.ok) process.exitCode = 1;
