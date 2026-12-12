#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const { values } = parseArgs({ options: {
  sdk: { type: "string" }, cli: { type: "string" }, downloads: { type: "string" }, recurrence: { type: "string" },
} });
for (const name of ["sdk", "cli", "downloads"]) assert.ok(values[name], "Missing --" + name);
const sdk = realpathSync(values.sdk);
const cli = realpathSync(values.cli);
const downloads = realpathSync(values.downloads);
const repo = fileURLToPath(new URL("../", import.meta.url));
const sibling = resolve(repo, "../Purqiek");
const results = join(repo, "test-results");
mkdirSync(results, { recursive: true });
const workspace = mkdtempSync(join(results, "joint-run-"));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const read = (file) => readFileSync(file, "utf8");
const json = (file) => JSON.parse(read(file));
const python = ["Scripts/python.exe", "bin/python"].map((name) => join(repo, ".venv", name)).find((file) => existsSync(file))
  ?? process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
const { importDiscoveryBundle, VERSION, restoreOriginal } = await import(pathToFileURL(sdk).href);
const schema = resolve(dirname(sdk), "../schemas/purqiek-discovery-1.schema.json");
const ajv = new Ajv2020({ strict: false });
addFormats(ajv);
const validate = ajv.compile(json(schema));
const browser = json(join(downloads, "report.json"));
const report = {
  provenance: "Local candidate verification. No public release provenance inferred.",
  sdk: { version: VERSION, entrySha256: sha(readFileSync(sdk)), installed: /[\\/]node_modules[\\/]zakruor[\\/]/.test(sdk) },
  cliSha256: sha(readFileSync(cli)), schemaSha256: sha(readFileSync(schema)), chrome: browser.version,
  chromeReportSha256: sha(readFileSync(join(downloads, "report.json"))),
  recurrence: "NOT_TESTED", publicRelease: "NOT_TESTED",
};

function graph(bundle) {
  assert.ok(validate(bundle), ajv.errorsText(validate.errors));
  const groups = ["resources", "eventCandidates", "evidence", "coverage", "originals"];
  const [resources, candidates, evidence, coverage] = groups.map((key) => {
    const index = new Map(bundle[key].map((record) => [record.id, record]));
    assert.equal(index.size, bundle[key].length, "duplicate " + key + " id");
    return index;
  });
  for (const item of resources.values()) assert.equal(coverage.get(item.coverageId)?.resourceId, item.id);
  for (const item of coverage.values()) assert.equal(resources.get(item.resourceId)?.coverageId, item.id);
  for (const item of candidates.values()) {
    assert.ok(resources.has(item.resourceId));
    assert.equal(evidence.get(item.evidenceId)?.candidateId, item.id);
    assert.equal(evidence.get(item.evidenceId)?.resourceId, item.resourceId);
    if (item.start) {
      const expected = item.start.timezone ? "zoned" : item.start.kind === "date" ? "date" :
        item.start.value.endsWith("Z") ? "utc" : "floating";
      assert.equal(item.timeSemantics, expected);
    }
  }
  for (const item of evidence.values()) {
    assert.ok(resources.has(item.resourceId));
    if (item.candidateId) {
      assert.equal(candidates.get(item.candidateId)?.resourceId, item.resourceId);
      assert.equal(candidates.get(item.candidateId)?.evidenceId, item.id);
    }
  }
  for (const warning of bundle.warnings ?? []) {
    if (warning.resourceId) assert.ok(resources.has(warning.resourceId));
    if (warning.candidateId) assert.ok(candidates.has(warning.candidateId));
  }
  const originals = bundle.originals.map(({ resourceId, data, sha256, size, captureKind }) => {
    const bytes = Buffer.from(data, "base64");
    assert.equal(bytes.toString("base64"), data);
    assert.equal(sha(bytes), sha256);
    assert.equal(bytes.length, size);
    assert.equal(resources.get(resourceId)?.sha256, sha256);
    assert.equal(resources.get(resourceId)?.size, size);
    const recovered = restoreOriginal(new Uint8Array(bytes));
    if (recovered.ok) assert.equal(sha(recovered.bytes), sha256);
    else {
      // A DOM text snapshot may include indentation after END:VCALENDAR. Preserve those bytes exactly.
      assert.equal(captureKind, "dom-text");
      assert.ok(/END:VCALENDAR\r?\n +$/.test(bytes.toString()));
      assert.ok(recovered.diagnostics.some((d) => d.code === "PARSE_INVALID_COMPONENT"));
    }
    return { captureKind, sha256, size, archiveDigestVerified: true, sdkIcsRecovery: recovered.ok ? "EXACT" : "BLOCKED",
      diagnostics: recovered.diagnostics.map((d) => d.code) };
  });
  return { counts: Object.fromEntries(groups.map((key) => [key, bundle[key].length])), originals };
}

function verify(directory, name) {
  const bundlePath = join(directory, "bundle.json");
  const source = read(bundlePath);
  const bundle = JSON.parse(source);
  const refs = graph(bundle);
  const bundleSha256 = sha(source);
  const run = (allowed) => {
    const target = join(workspace, name + (allowed ? "-cli.ics" : "-denied.ics"));
    const child = spawnSync(process.execPath, [cli, "import-discovery", bundlePath, "--json", "--to-ics", target,
      ...(allowed ? ["--allow-lossy"] : [])], { encoding: "utf8", timeout: 60_000, maxBuffer: 16 * 1024 * 1024 });
    assert.equal(child.status, allowed ? 0 : 3, child.stderr);
    const response = JSON.parse(child.stdout);
    if (allowed) assert.equal(read(target), response.ics.text);
    else assert.equal(existsSync(target), false);
    return response;
  };
  const rejected = importDiscoveryBundle(source);
  const cliRejected = run(false);
  for (const denied of [rejected, cliRejected]) {
    assert.equal(denied.status, "BLOCKED");
    assert.equal(denied.ok, false);
    assert.equal(denied.ics, undefined);
    assert.ok(denied.diagnostics.some((d) => d.code === "BUNDLE_LOSSY_BLOCKED"));
  }
  const accepted = importDiscoveryBundle(source, { allowLossy: true, dtstamp: "20260101T000000Z" });
  const invoked = run(true);
  const expected = bundle.eventCandidates.filter((item) => item.start);
  for (const result of [accepted, invoked]) {
    assert.ok(result.ok && result.status === "LOSSY");
    assert.ok(result.diagnostics.some((d) => d.code === "LOSSY_AUTHORIZED" && d.message.includes(bundleSha256)));
    assert.deepEqual(result.ics.included, expected.map((item) => item.id));
    assert.deepEqual(result.ics.excluded.map((item) => item.id), bundle.eventCandidates.filter((item) => !item.start).map((item) => item.id));
    assert.deepEqual(result.ics.excluded, rejected.excluded);
    assert.deepEqual(result.ics.excluded, cliRejected.excluded);
    assert.equal(result.ics.sha256, sha(result.ics.text));
    assert.equal(result.ics.bytes, Buffer.byteLength(result.ics.text));
  }
  const outputs = { purqiek: read(join(directory, "events.ics")), sdk: accepted.ics.text, cli: invoked.ics.text };
  const independent = spawnSync(python, ["-X", "utf8", join(repo, "tools/joint_acceptance.py")], {
    input: JSON.stringify({ candidates: expected, originals: bundle.originals, outputs }),
    encoding: "utf8", timeout: 120_000,
  });
  assert.equal(independent.status, 0, independent.stderr);
  const comparison = JSON.parse(independent.stdout);
  assert.ok(comparison.cancelled > 0);
  return { bundleSha256, ...refs, sdkDefault: rejected.status, cliDefaultExit: 3, authorized: accepted.status,
    cliAuthorizedExit: 0, excluded: accepted.ics.excluded, included: accepted.ics.eventCount, comparison,
    outputDigests: Object.fromEntries(Object.entries(outputs).map(([k, text]) => [k, sha(text)])) };
}

async function captureRecurrence() {
  const fixture = realpathSync(values.recurrence);
  assert.equal(fixture, realpathSync(join(sibling, "fixtures/ics/extended.ics")));
  const bytes = readFileSync(fixture);
  const extension = realpathSync(join(sibling, "dist/extension"));
  assert.equal(extension, join(realpathSync(sibling), "dist/extension"));
  const manifest = json(join(extension, "manifest.json"));
  assert.deepEqual(manifest.host_permissions, []);
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "storage", "sidePanel"]);
  const digests = {};
  for (const file of readdirSync(extension, { recursive: true, withFileTypes: true })) {
    assert.ok(file.isFile() || file.isDirectory());
    if (file.isDirectory()) continue;
    const path = join(file.parentPath, file.name);
    digests[relative(extension, path).replaceAll("\\", "/")] = sha(readFileSync(path));
  }
  assert.deepEqual(digests, browser.files, "Production build changed since Chrome acceptance");
  const capture = join(workspace, "recurrence");
  mkdirSync(capture);
  let fetches = 0;
  const server = createServer((req, res) => {
    if (req.url === "/") res.writeHead(200, { "content-type": "text/html" })
      .end('<a href="/extended.ics">Series</a><a href="/skip.ics?token=fixture">Uncollected</a>');
    else if (req.url === "/extended.ics") {
      fetches++;
      res.writeHead(200, { "content-type": "text/calendar" }).end(bytes);
    } else res.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  let context;
  try {
    context = await chromium.launchPersistentContext(join(workspace, "profile"), {
      channel: "chrome", headless: true, ignoreDefaultArgs: ["--disable-extensions"],
      args: ["--enable-unsafe-extension-debugging"], acceptDownloads: true, timeout: 120_000,
    });
    assert.equal(context.browser().version(), browser.version);
    const cdp = await context.browser().newBrowserCDPSession();
    const { id } = await cdp.send("Extensions.loadUnpacked", { path: extension });
    const panel = await context.newPage();
    await panel.goto("chrome-extension://" + id + "/sidepanel.html");
    const page = context.pages()[0];
    const url = "http://127.0.0.1:" + server.address().port + "/";
    await page.goto(url);
    await page.bringToFront();
    const tabs = (await cdp.send("Target.getTargets", { filter: [{ type: "tab" }] })).targetInfos;
    const tab = tabs.find((t) => t.url === url && t.embedderData?.tabActive);
    await cdp.send("Extensions.triggerAction", { id, targetId: tab.targetId });
    const scan = await panel.evaluate(() => chrome.runtime.sendMessage({ type: "scan" }));
    assert.ok(scan.ok, scan.error);
    assert.equal(scan.data.pageUrl, url);
    assert.equal(fetches, 1);
    await panel.bringToFront();
    await panel.locator("#tab-exports").click();
    await panel.getByRole("checkbox", { name: /Include unredacted current captures/ }).check();
    for (const [label, file] of [["Download bundle JSON", "bundle.json"], ["Download events ICS", "events.ics"]]) {
      const [download] = await Promise.all([panel.waitForEvent("download"), panel.getByRole("button", { name: label }).click()]);
      await download.saveAs(join(capture, file));
    }
    assert.equal(json(join(capture, "bundle.json")).originals[0]?.sha256, sha(bytes));
    return capture;
  } finally {
    server.close();
    await context?.close();
  }
}

try {
  assert.equal(browser.result, "PASS");
  assert.equal(browser.channel, "chrome");
  assert.deepEqual(browser.manifest.host_permissions, []);
  const files = new Map(browser.downloads.map((item) => [item.file, item]));
  for (const name of ["bundle.json", "metadata.json", "events.ics", "response-v1.ics", "response-v2.ics", "feeds.txt"]) {
    const bytes = readFileSync(join(downloads, name));
    assert.equal(sha(bytes), files.get(name)?.sha256);
    assert.equal(bytes.length, files.get(name)?.bytes);
  }
  assert.deepEqual(json(join(downloads, "metadata.json")).originals, []);
  report.primary = verify(downloads, "primary");
  assert.ok(report.primary.originals.some((item) => item.captureKind === "http-response" && item.sha256 === files.get("response-v2.ics").sha256));
  assert.ok(report.primary.comparison.explicitEnds > 0);
  assert.ok(report.primary.comparison.timezones.length > 0);
  assert.deepEqual(report.primary.comparison.timeSemantics, ["date", "utc", "zoned"]);
  console.log("Primary", JSON.stringify(report.primary.comparison));
  if (values.recurrence) {
    report.supplement = verify(await captureRecurrence(), "recurrence");
    assert.ok(report.supplement.comparison.masterWithCancelledOverride);
    report.recurrence = "PASS";
    console.log("Supplement", JSON.stringify(report.supplement.comparison));
  }
  report.localChecks = "PASS";
} catch (error) {
  report.localChecks = "FAILED";
  throw error;
} finally {
  writeFileSync(join(results, "joint-acceptance.json"), JSON.stringify(report, null, 2) + "\n");
}
