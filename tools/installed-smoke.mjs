import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";


mkdirSync("test-results", { recursive: true });
const cwd = mkdtempSync(resolve("test-results", "installed-"));
const npm = (args, directory) => {
  const cli = process.env.npm_execpath || (process.platform === "win32" ? resolve(process.execPath, "../node_modules/npm/bin/npm-cli.js") : undefined);
  if (cli) return execFileSync(process.execPath, [cli, ...args], { cwd: directory, encoding: "utf8" });
  return execFileSync("npm", args, { cwd: directory, encoding: "utf8" });
};
const artifact = process.argv[2] ? resolve(process.argv[2]) : join(cwd, JSON.parse(npm(["pack", "--json", "--pack-destination", "." + cwd.slice(process.cwd().length)], process.cwd()))[0].filename);
writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }));
npm(["install", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline", "./" + (await import("node:path")).relative(cwd, artifact).replaceAll("\\", "/")], cwd);
writeFileSync(join(cwd, "consumer.mjs"), 'export * from "zakruor"; export const loaded = import.meta.resolve("zakruor");');
const sdk = await import(pathToFileURL(join(cwd, "consumer.mjs")));
assert.equal(sdk.loaded, pathToFileURL(join(cwd, "node_modules", "zakruor", "dist", "index.js")).href);
const cli = resolve(process.argv[3] ?? "apps/cli/dist-bin/zakruor.js");
const input = readFileSync("fixtures/ics/basic.ics");
const bundle = readFileSync("fixtures/bundles/valid-bundle.json", "utf8");
writeFileSync(join(cwd, "input file.ics"), input);
writeFileSync(join(cwd, "bundle.json"), bundle);
const digest = value => createHash("sha256").update(value).digest("hex");
assert.equal(digest(sdk.restoreOriginal(input).bytes), digest(input));
assert.equal(sdk.importDiscoveryBundle(bundle).ics, undefined);
function run(args, expected = 0) {
  const result = spawnSync(process.execPath, [cli, ...args], { input, cwd, encoding: "utf8", timeout: 20000 });
  assert.equal(result.status, expected, JSON.stringify({ args, stderr: result.stderr, stdout: result.stdout.slice(0, 200) }));
  if (!args.includes("--json")) return result.stdout;
  assert.equal(result.stderr, "");
  return JSON.parse(result.stdout);
}
assert.equal(run(["roundtrip", "--json", "-"]).bytesVerified, true);
assert.equal(run(["convert", "input file.ics", "--json", "--to=jcal", "-o", "out.json"]).ok, true);
assert.equal(sdk.convertCalendar(readFileSync(join(cwd, "out.json")), { to: "ics" }).ok, true);
assert.equal(digest(run(["convert", "-", "--to", "ics"])), digest(input));
run(["validate", "input file.ics", "--typo", "--json"], 2);
run(["validate", "missing", "--json"], 5);
run(["roundtrip", "input file.ics", "-o", "input file.ics", "--json"], 2);
linkSync(join(cwd, "input file.ics"), join(cwd, "hardlink.ics"));
run(["inspect", "input file.ics", "-o", "hardlink.ics", "--json"], 2);
if (process.platform === "win32") run(["validate", "input file.ics", "-o", "INPUT FILE.ICS", "--json"], 2);
let symlink = "NOT_TESTED";
try {
  symlinkSync("input file.ics", join(cwd, "linked.ics"));
  run(["inspect", "input file.ics", "-o", "linked.ics", "--json"], 2);
  symlink = "PASS";
} catch (error) { if (error.code !== "EPERM") throw error; }
const args = ["import-discovery", "bundle.json", "--json", "--to-ics", "accepted.ics"];
assert.equal(run(args, 3).ics, undefined);
assert.equal(existsSync(join(cwd, "accepted.ics")), false);
assert.equal(run([...args, "--allow-lossy"]).ics.sha256, digest(readFileSync(join(cwd, "accepted.ics"))));
assert.equal(digest(readFileSync(join(cwd, "input file.ics"))), digest(input));
console.log(JSON.stringify({ sdk: sdk.VERSION, node: process.version, sdkDigest: digest(readFileSync(artifact)), cliDigest: digest(readFileSync(cli)), symlink, inputDigest: digest(input), ok: true }));
