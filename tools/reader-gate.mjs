import { readFileSync, realpathSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";

export const sdkPath = realpathSync(process.env.ZAKRUOR_SDK ?? "dist/index.js");
export const sdkUrl = pathToFileURL(sdkPath);

export function checkEvidence(report, name) {
  // RFC 6868 permits native line breaks. Compare raw values to the matching platform corpus.
  const path = name === "z13-adjudication" && process.platform === "linux"
    ? "docs/acceptance/stable/z13-linux.json"
    : "docs/acceptance/rc2/evidence/" + name + ".json";
  const reference = JSON.parse(readFileSync(path, "utf8"));
  const allowed = new Set(["RFC_EQUIVALENT", "THIRD_PARTY_NONCONFORMING", "THIRD_PARTY_INCOMPLETE"]);
  const changed = [];
  if (reference.rulesSha256 !== report.rulesSha256) changed.push("rules");
  if (reference.cases.length !== report.cases.length) changed.push("case count");
  for (const [i, row] of report.cases.entries()) {
    const previous = reference.cases[i];
    const keys = ["id", "file", "sourceSha256", "sdkJcalSha256", "sdkIcsSha256", "zakruor", "differences", "javaWarnings"];
    if (row.status !== "ADJUDICATED" || !previous ||
        keys.some(key => !isDeepStrictEqual(row[key], previous[key])) ||
        row.differences.some(d => !allowed.has(d.category) || !d.reason || !d.rfc)) {
      changed.push(row.file ?? row.id);
    }
  }
  report.reviewRequired = changed;
  return changed.length ? "FAILED" : "PASS";
}
