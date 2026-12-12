#!/usr/bin/env node
// Test-only JVM reader. Run after tools/strict-jcal.mjs. No Java dependencies enter the product.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

const dir = "test-results/biweekly";
mkdirSync(dir, { recursive: true });
const sha = (value) => createHash("sha256").update(value).digest("hex");
const input = readFileSync("test-results/strict-jcal.json");
const corpus = JSON.parse(input);
assert.equal(corpus.cases.length, 12);
const dependencies = [
  ["net.sf.biweekly", "biweekly", "0.6.8", "4077af25a5f932a609fe6a369082c3c383189e8a73b111bcdb3b1e03da635ffb",
    "FreeBSD (BSD-2-Clause)", ["biweekly/biweekly.license", "biweekly/commons-codec.license", "biweekly/google-rfc-2445.license"]],
  ["com.github.mangstadt", "vinnie", "2.0.2", "f75c47679f85d8bb2a8508338c77fbe4d75520e551c3b93fde5cf93f7c5e59c4",
    "MIT", ["LICENSES"]],
  ["com.fasterxml.jackson.core", "jackson-core", "2.23.0", "449798beb4c4ec26de9cc25b39ca2198036883fb905ca968cbef7136d19a25d9",
    "Apache-2.0", ["META-INF/LICENSE", "META-INF/NOTICE", "META-INF/FastDoubleParser-LICENSE",
      "META-INF/FastDoubleParser-ThirdParty-LICENSE", "META-INF/Schubfach-LICENSE"]],
].map(([group, artifact, version, sha256, license, notices]) => ({
  group, artifact, version, sha256, license, notices,
  url: "https://repo.maven.apache.org/maven2/" + [group.replaceAll(".", "/"), artifact, version, artifact + "-" + version + ".jar"].join("/"),
}));
const classpath = [dir];
for (const dep of dependencies) {
  const file = join(dir, dep.artifact + "-" + dep.version + ".jar");
  if (!existsSync(file)) {
    const response = await fetch(dep.url, { redirect: "error", signal: AbortSignal.timeout(30_000) });
    assert.equal(response.status, 200);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(sha(bytes), dep.sha256);
    writeFileSync(file, bytes, { flag: "wx" });
  }
  assert.equal(sha(readFileSync(file)), dep.sha256);
  classpath.push(file);
}

const java = String.raw`
import biweekly.ICalendar;
import biweekly.io.StreamReader;
import biweekly.io.json.JCalReader;
import biweekly.io.text.ICalReader;
import com.fasterxml.jackson.core.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

class IndependentReader {
    public static void main(String[] args) throws Exception {
        var input = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        try (JsonGenerator output = new JsonFactory().createGenerator(System.out)) {
            output.writeStartArray();
            String line;
            while ((line = input.readLine()) != null) {
                String source = new String(Base64.getDecoder().decode(line.substring(1)), StandardCharsets.UTF_8);
                output.writeStartObject();
                try (StreamReader reader = line.startsWith("J") ? new JCalReader(source) : new ICalReader(source)) {
                    ICalendar calendar = reader.readNext();
                    if (calendar == null) throw new IOException("Missing calendar");
                    output.writeNumberField("events", calendar.getEvents().size());
                    output.writeArrayFieldStart("warnings");
                    for (var warning : reader.getWarnings()) output.writeString(warning.toString());
                    output.writeEndArray();
                    if (reader.readNext() != null) throw new IOException("Unexpected additional calendar");
                    output.writeStringField("json", calendar.writeJson());
                } catch (Exception ex) {
                    output.writeStringField("error", ex.getClass().getName());
                }
                output.writeEndObject();
            }
            output.writeEndArray();
        }
    }
}
`;
writeFileSync(join(dir, "IndependentReader.java"), java);
function run(tool, args, stdin = "") {
  const result = spawnSync(tool, args, { input: stdin, encoding: "utf8", timeout: 60_000, maxBuffer: 8 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}
const cp = classpath.join(delimiter);
run("javac", ["-proc:none", "-cp", cp, "-d", dir, join(dir, "IndependentReader.java")]);
const lines = [];
for (const row of corpus.cases) {
  assert.match(row.file, /^(?:ics|jcal)\/[a-z-]+\.ics$/);
  const bytes = readFileSync(join("fixtures", row.file));
  assert.equal(sha(bytes), row.sourceSha256);
  const component = row.readers.sdkJcal;
  assert.equal(sha(component.json), component.sha256);
  lines.push("J" + Buffer.from(component.json).toString("base64"), "I" + bytes.toString("base64"));
}
const reads = JSON.parse(run("java", ["-Xmx128m", "-Duser.timezone=UTC", "-Duser.language=en",
  "-cp", cp, "IndependentReader"], lines.join("\n") + "\n"));
assert.equal(reads.length, lines.length);
const report = {
  java: run("java", ["--version"]).split(/\r?\n/)[0],
  purpose: "Test-only. Read unmodified SDK jCal and source ICS independently. Jackson Core 2.23.0 replaces the POM's older 2.16.1 for this probe. No optional databind.",
  strictEvidenceSha256: sha(input), sdkSha256: corpus.installedEntrySha256, dependencies,
  cases: corpus.cases.map((row, i) => {
    const jcal = reads[2 * i], ics = reads[2 * i + 1];
    const sdk = JSON.parse(row.readers.sdkJcal.json);
    const expectedEvents = sdk[2].filter(([name]) => name === "vevent").length;
    const read = !jcal.error && jcal.events === expectedEvents;
    return { file: row.file, jcalSha256: row.readers.sdkJcal.sha256, expectedEvents, jcal, ics,
      read, identicalReaderOutputs: read && !ics.error && isDeepStrictEqual(JSON.parse(jcal.json), JSON.parse(ics.json)),
      unchangedFromSdk: read && isDeepStrictEqual(sdk, JSON.parse(jcal.json)) };
  }),
};
const failures = report.cases.filter((r) => !r.read || r.ics.error || !r.identicalReaderOutputs || !r.unchangedFromSdk ||
  r.jcal.warnings.length || r.ics.warnings.length);
report.readerFailures = failures.map((r) => r.file);
report.status = failures.length ? "FAILED" : "PASS";
for (const row of report.cases) console.log(row.file, row.read, row.identicalReaderOutputs, row.unchangedFromSdk, row.jcal.warnings?.length, row.ics.warnings?.length);
writeFileSync("test-results/biweekly-jcal.json", JSON.stringify(report, null, 2) + "\n");
if (failures.length) process.exitCode = 1;
