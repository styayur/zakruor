#!/usr/bin/env node
/**
 * Packages release assets from an already-built tree.
 * Run `npm run build` first. Produces release/ with a SHA256SUMS.txt.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createZip, readZipEntries } from "./zip.mjs";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const version = pkg.version;
const out = process.argv.includes("--candidate") ? "release/candidate" : "release";
const stage = join(out, ".stage");

for (const required of ["dist/index.js", "dist-web/index.html", "apps/cli/dist-bin/zakruor.js"]) {
  if (!existsSync(required)) {
    console.error(`missing build artifact ${required}; run "npm run build" first`);
    process.exit(1);
  }
}

if (existsSync(out) && readdirSync(out).length > 0) throw new Error("Choose an empty packaging directory. Existing release assets are immutable.");
mkdirSync(stage, { recursive: true });
mkdirSync(join(stage, "zakruor-cli"), { recursive: true });
mkdirSync(join(stage, "zakruor-web"), { recursive: true });


// SDK tarball via npm pack.
if (process.env.npm_execpath) {
  execFileSync(process.execPath, [process.env.npm_execpath, "pack", "--pack-destination", out], { stdio: "inherit" });
} else {
  execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", ["pack", "--pack-destination", out], {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}
const packed = readdirSync(out).find((name) => name.startsWith(`${pkg.name}-`) && name.endsWith(".tgz"));
if (!packed) throw new Error("npm pack did not produce a tarball");
const sdkAsset = `zakruor-sdk-v${version}.tgz`;
renameSync(join(out, packed), join(out, sdkAsset));

// CLI archive.
cpSync("apps/cli/dist-bin/zakruor.js", join(stage, "zakruor-cli", "zakruor.js"));
cpSync("LICENSE", join(stage, "zakruor-cli", "LICENSE"));
cpSync("README.md", join(stage, "zakruor-cli", "README.md"));
cpSync("CHANGELOG.md", join(stage, "zakruor-cli", "CHANGELOG.md"));
createZip(join(stage, "zakruor-cli"), join(out, `zakruor-cli-v${version}.zip`));

// Web archive.
cpSync("dist-web", join(stage, "zakruor-web"), { recursive: true });
createZip(join(stage, "zakruor-web"), join(out, `zakruor-web-v${version}.zip`));

rmSync(stage, { recursive: true, force: true });

const assets = [`zakruor-sdk-v${version}.tgz`, `zakruor-cli-v${version}.zip`, `zakruor-web-v${version}.zip`];
const cliEntries = readZipEntries(join(out, `zakruor-cli-v${version}.zip`));
const webEntries = readZipEntries(join(out, `zakruor-web-v${version}.zip`));
const checks = [
  { name: "cli-contents", ok: ["zakruor.js", "LICENSE", "README.md", "CHANGELOG.md"].every((entry) => cliEntries.includes(entry)), detail: cliEntries.join(",") },
  { name: "web-contents", ok: ["index.html"].every((entry) => webEntries.includes(entry)) && webEntries.some((entry) => entry.startsWith("assets/")), detail: `${webEntries.length} entries` },
  { name: "forward-slash-paths", ok: [...cliEntries, ...webEntries].every((entry) => !entry.includes("\\")), detail: "no backslash separators" },
];
const sums = assets
  .map((name) => `${createHash("sha256").update(readFileSync(join(out, name))).digest("hex")}  ${name}`)
  .join("\n");
writeFileSync(join(out, "SHA256SUMS.txt"), `${sums}\n`, "utf8");

mkdirSync("test-results", { recursive: true });
const report = {
  generatedAt: new Date().toISOString(),
  version,
  assets: assets.map((name) => ({ name, bytes: readFileSync(join(out, name)).byteLength })),
  cliEntries,
  webEntries,
  checks,
  verdict: checks.every((check) => check.ok) ? "PASS" : "FAIL",
};
writeFileSync("test-results/release-package.json", `${JSON.stringify(report, null, 2)}
`, "utf8");
for (const check of checks) console.log(`${check.ok ? "PASS" : "FAIL"} ${check.name} — ${check.detail}`);
for (const entry of readdirSync(out).sort()) {
  const size = readFileSync(join(out, entry)).byteLength;
  console.log(`${entry}  ${(size / 1024).toFixed(1)} KiB`);
}
if (report.verdict !== "PASS") process.exit(1);
