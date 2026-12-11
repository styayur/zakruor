#!/usr/bin/env node
/** Ensures the version is consistent across package, source and web entry. */
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const versionFile = readFileSync("src/version.ts", "utf8");
const html = readFileSync("apps/web/index.html", "utf8");

const problems = [];
const sourceVersion = /VERSION\s*=\s*"([^"]+)"/.exec(versionFile)?.[1];
if (sourceVersion !== pkg.version) problems.push(`src/version.ts has ${sourceVersion}, package.json has ${pkg.version}`);
if (!html.includes(`v${pkg.version}`)) problems.push(`apps/web/index.html does not mention v${pkg.version}`);

const tagIndex = process.argv.indexOf("--tag");
if (tagIndex !== -1) {
  const tag = process.argv[tagIndex + 1] ?? "";
  if (tag !== `v${pkg.version}`) problems.push(`tag ${tag} does not match v${pkg.version}`);
}

if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  process.exit(1);
}
console.log(`version consistent: ${pkg.version}`);
