#!/usr/bin/env node
/** High-signal secret pattern scan over source-controlled files. */
import {
  closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";

const SKIP_DIRS = new Set([".git", "node_modules", ".venv", "dist", "dist-web", "test-results", "playwright-report", "release"]);
const PATTERNS = [
  { name: "aws-access-key", expression: /AKIA[0-9A-Z]{16}/ },
  { name: "github-token", expression: /gh[pousr]_[A-Za-z0-9]{36,}/ },
  { name: "slack-token", expression: /xox[baprs]-[0-9A-Za-z-]{10,}/ },
  { name: "private-key", expression: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "google-api-key", expression: /AIza[0-9A-Za-z_-]{35}/ },
];

const root = realpathSync(".");
const readFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const findings = [];
const scanErrors = [];
let scanned = 0;

function isWithinRoot(path) {
  const location = relative(root, path);
  return !isAbsolute(location) && location !== ".." && !location.startsWith(`..${sep}`);
}

function scanFile(path, file) {
  const fd = openSync(path, readFlags);
  try {
    const opened = fstatSync(fd);
    const current = lstatSync(path);
    // Read the verified descriptor so a later rename cannot redirect the scan.
    if (!opened.isFile() || !current.isFile() ||
        opened.dev !== current.dev || opened.ino !== current.ino || !isWithinRoot(realpathSync(path))) {
      throw new Error("path changed or resolved outside the checkout");
    }
    if (opened.size > 2 * 1024 * 1024) return;
    const text = readFileSync(fd, "utf8");
    scanned += 1;
    for (const pattern of PATTERNS) {
      if (pattern.expression.test(text)) findings.push({ file, pattern: pattern.name });
    }
  } finally {
    closeSync(fd);
  }
}

function walk(directory) {
  if (!isWithinRoot(realpathSync(directory))) throw new Error("directory is outside the checkout");
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const path = join(directory, entry.name);
    const file = relative(root, path).replace(/\\/g, "/");
    if (entry.isSymbolicLink()) {
      scanErrors.push({ file, reason: "symbolic link refused" });
      continue;
    }
    if (entry.isDirectory()) {
      walk(path);
      continue;
    }
    if (!entry.isFile() || /\.(png|jpg|jpeg|gif|ico|zip|tgz|woff2?|pdf)$/i.test(entry.name)) continue;
    try {
      scanFile(path, file);
    } catch (error) {
      scanErrors.push({ file, reason: error.code ?? error.message });
    }
  }
}

walk(root);
const report = {
  ok: findings.length === 0 && scanErrors.length === 0,
  generatedAt: new Date().toISOString(),
  scannedFiles: scanned,
  patterns: PATTERNS.map((pattern) => pattern.name),
  findings,
  scanErrors,
};
mkdirSync("test-results", { recursive: true });
writeFileSync("test-results/secret-scan.json", `${JSON.stringify(report, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ ok: report.ok, scannedFiles: scanned, findings: findings.length, scanErrors: scanErrors.length }, null, 2));
if (!report.ok) process.exitCode = 1;
