import { Ajv2020 } from "ajv/dist/2020.js";
import * as addFormatsModule from "ajv-formats";
import schema from "../../../schemas/purqiek-discovery-1.schema.json" with { type: "json" };
import { diag, type ConversionStatus, type Diagnostic } from "../../diagnostics/diagnostics.js";
import { sha256Hex } from "../../document/sha256.js";
import { parseTime } from "../../domain/time.js";
import { jcalToIcs, type JCalProperty } from "../jcal/jcal.js";
import { PRODID } from "../../version.js";

export const DISCOVERY_SCHEMA = "purqiek-discovery/1";

const KNOWN_BUNDLE_FIELDS = new Set([
  "schema", "generator", "createdAt", "resources", "eventCandidates", "evidence", "coverage", "originals", "warnings",
]);

const SENSITIVE_PARAM_RE = /^(token|key|apikey|api_key|sig|signature|auth|password|passwd|secret|private|session|code|access_token)$/i;

interface TimeValue {
  kind: "date" | "date-time" | "unknown";
  value: string;
  timezone?: string;
  offset?: string;
}

interface BundleResource {
  id: string;
  resourceType: string;
  detectionMethod: string;
  title?: string;
  sourceUrl?: string;
  sourceKind?: string;
  pageUrl: string;
  contentAccess: string;
  sensitiveUrl?: boolean;
  sha256?: string;
  size?: number;
  coverageId: string;
  diagnosticCodes?: string[];
  warnings?: string[];
}

interface BundleCandidate {
  id: string;
  resourceId: string;
  uid?: string;
  recurrenceId?: string;
  title?: string;
  start?: TimeValue;
  end?: TimeValue;
  timeSemantics: "date" | "floating" | "zoned" | "utc" | "offset" | "unknown";
  evidenceId: string;
  detector: { name: string; version: string };
  status: "confirmed" | "incomplete" | "ambiguous" | "cancelled" | "postponed" | "rescheduled" | "unknown";
  warnings: string[];
}

interface BundleEvidence {
  id: string;
  resourceId: string;
  candidateId?: string;
  sourceKind: string;
  pageUrl: string;
  jsonPath?: string;
  selector?: string;
  textSnippet?: string;
}

interface BundleCoverage {
  id: string;
  resourceId: string;
  scope: string;
  basis: string;
}

interface BundleOriginal {
  id: string;
  resourceId: string;
  contentType: string;
  sha256: string;
  encoding: "base64";
  data: string;
  size: number;
}

interface BundleWarning {
  code: string;
  message: string;
  resourceId?: string;
}

export interface DiscoveryBundle {
  schema: string;
  generator: { name: string; version: string };
  createdAt?: string;
  resources: BundleResource[];
  eventCandidates: BundleCandidate[];
  evidence: BundleEvidence[];
  coverage: BundleCoverage[];
  originals: BundleOriginal[];
  warnings?: BundleWarning[];
}

export interface ExcludedCandidate {
  id: string;
  code: string;
  reason: string;
}

export interface ImportResult {
  ok: boolean;
  status: ConversionStatus;
  schema: string | null;
  generator?: { name: string; version: string };
  createdAt?: string;
  counts: { resources: number; eventCandidates: number; evidence: number; coverage: number; originals: number };
  resources: { id: string; resourceType: string; title?: string; contentAccess: string; detectionMethod: string; coverageScope?: string; sensitiveUrl: boolean }[];
  candidates: { id: string; title?: string; uid?: string; timeSemantics: string; start?: string; end?: string; status: string }[];
  diagnostics: Diagnostic[];
  ics?: {
    text: string;
    sha256: string;
    bytes: number;
    eventCount: number;
    included: string[];
    excluded: ExcludedCandidate[];
  };
}

export interface ImportOptions {
  generateIcs?: boolean;
  dtstamp?: string;
  maxBytes?: number;
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
const addFormats = (addFormatsModule as unknown as { default: (ajv: unknown) => unknown }).default;
addFormats(ajv);
const validateBundleSchema = ajv.compile(schema as object);

function isSensitiveUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password) return true;
    for (const key of parsed.searchParams.keys()) {
      if (SENSITIVE_PARAM_RE.test(key)) return true;
    }
  } catch {
    if (/:\/\/[^/@]+@/.test(url)) return true;
  }
  return false;
}

interface IcsTime {
  type: "date" | "date-time";
  value: string;
  tzid?: string;
  kind: "date" | "floating" | "zoned" | "utc" | "offset";
  epochKey?: string;
}

function convertBundleTime(time: TimeValue | undefined, semantics: BundleCandidate["timeSemantics"], field: string): { ok: true; time: IcsTime } | { ok: false; reason: string } {
  if (!time || time.kind === "unknown") return { ok: false, reason: `${field} is missing or explicitly unknown.` };
  if (semantics === "unknown") return { ok: false, reason: "Candidate time semantics are unknown; no time is invented." };
  if (time.kind === "date") {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(time.value.trim());
    if (!match) return { ok: false, reason: `${field} is not a valid ISO date.` };
    if (semantics !== "date") return { ok: false, reason: `${field} is a date but semantics say "${semantics}".` };
    const parsed = parseTime(`${match[1]}${match[2]}${match[3]}`);
    if (!parsed.ok) return { ok: false, reason: parsed.error ?? `${field} is invalid.` };
    return { ok: true, time: { type: "date", value: `${match[1]}${match[2]}${match[3]}`, kind: "date" } };
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$/.exec(time.value.trim());
  if (!match) return { ok: false, reason: `${field} is not a valid ISO date-time.` };
  const datePart = `${match[1]}${match[2]}${match[3]}T${match[4]}${match[5]}${match[6] ?? "00"}`;
  const suffix = match[7];
  if (suffix === "Z") {
    if (semantics !== "utc") return { ok: false, reason: `${field} ends with Z but semantics say "${semantics}".` };
    const parsed = parseTime(`${datePart}Z`);
    if (!parsed.ok) return { ok: false, reason: parsed.error ?? `${field} is invalid.` };
    return { ok: true, time: { type: "date-time", value: `${datePart}Z`, kind: "utc" } };
  }
  if (suffix && /^[+-]/.test(suffix)) {
    if (semantics !== "offset") return { ok: false, reason: `${field} has a numeric offset but semantics say "${semantics}".` };
    const offset = suffix.replace(":", "");
    const parsed = parseTime(`${datePart}${offset}`);
    if (!parsed.ok) return { ok: false, reason: parsed.error ?? `${field} is invalid.` };
    return { ok: true, time: { type: "date-time", value: `${datePart}${offset}`, kind: "offset" } };
  }
  if (semantics === "zoned") {
    if (!time.timezone) return { ok: false, reason: `${field} is zoned but carries no time zone identifier.` };
    const parsed = parseTime(datePart, time.timezone);
    if (!parsed.ok) return { ok: false, reason: parsed.error ?? `${field} is invalid.` };
    return { ok: true, time: { type: "date-time", value: datePart, tzid: time.timezone, kind: "zoned" } };
  }
  if (semantics === "floating") {
    const parsed = parseTime(datePart);
    if (!parsed.ok) return { ok: false, reason: parsed.error ?? `${field} is invalid.` };
    return { ok: true, time: { type: "date-time", value: datePart, kind: "floating" } };
  }
  return { ok: false, reason: `${field} lacks a zone or offset while semantics are "${semantics}".` };
}

function toJcalDateValue(icsValue: string): string {
  if (/^\d{8}$/.test(icsValue)) return `${icsValue.slice(0, 4)}-${icsValue.slice(4, 6)}-${icsValue.slice(6, 8)}`;
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z|[+-]\d{4})?$/.exec(icsValue);
  if (!match) return icsValue;
  const suffix = match[7] === "Z" ? "Z" : match[7] ? `${match[7].slice(0, 3)}:${match[7].slice(3)}` : "";
  return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}${suffix}`;
}

function timeProperty(name: string, time: IcsTime): JCalProperty {
  const params: Record<string, string[]> = {};
  if (time.tzid) params.tzid = [time.tzid];
  if (time.type === "date") params.value = ["DATE"];
  return [name, params, time.type, toJcalDateValue(time.value)];
}

function decodeBase64(data: string): Uint8Array | null {
  try {
    const binary = globalThis.atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function totalCount(diagnostics: readonly Diagnostic[]): { error: number; warning: number; info: number } {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const diagnostic of diagnostics) counts[diagnostic.severity] += 1;
  return counts;
}

function blockedResult(schemaName: string | null, diagnostics: Diagnostic[]): ImportResult {
  return {
    ok: false,
    status: "BLOCKED",
    schema: schemaName,
    counts: { resources: 0, eventCandidates: 0, evidence: 0, coverage: 0, originals: 0 },
    resources: [],
    candidates: [],
    diagnostics,
  };
}

export function importDiscoveryBundle(input: string | object, options: ImportOptions = {}): ImportResult {
  const diagnostics: Diagnostic[] = [];
  const maxBytes = options.maxBytes ?? 12 * 1024 * 1024;
  const text = typeof input === "string" ? input : JSON.stringify(input);
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    diagnostics.push(diag("BUNDLE_SIZE_LIMIT", "error", `Bundle exceeds the ${maxBytes} byte limit.`, { status: "BLOCKED" }));
    return blockedResult(null, diagnostics);
  }

  let data: unknown;
  try {
    data = typeof input === "string" ? JSON.parse(input) : input;
  } catch (error) {
    diagnostics.push(diag("BUNDLE_INVALID_JSON", "error", `Bundle is not valid JSON: ${(error as Error).message}`, { status: "BLOCKED" }));
    return blockedResult(null, diagnostics);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    diagnostics.push(diag("BUNDLE_NOT_OBJECT", "error", "Bundle must be a JSON object.", { status: "BLOCKED" }));
    return blockedResult(null, diagnostics);
  }

  const declaredSchema = (data as { schema?: unknown }).schema;
  const schemaName = typeof declaredSchema === "string" ? declaredSchema : null;
  if (schemaName && schemaName.startsWith("purqiek-discovery/") && schemaName !== DISCOVERY_SCHEMA) {
    diagnostics.push(
      diag("BUNDLE_SCHEMA_UNSUPPORTED", "error", `Bundle schema "${schemaName}" is not supported; this engine reads "${DISCOVERY_SCHEMA}".`, {
        originalValue: schemaName,
        status: "BLOCKED",
      }),
    );
    return blockedResult(schemaName, diagnostics);
  }

  if (!validateBundleSchema(data)) {
    for (const error of validateBundleSchema.errors ?? []) {
      diagnostics.push(
        diag("BUNDLE_SCHEMA_INVALID", "error", `${error.instancePath || "/"} ${error.message ?? "is invalid"}`, {
          sourcePath: error.instancePath || "/",
          status: "BLOCKED",
        }),
      );
    }
    return blockedResult(schemaName, diagnostics);
  }

  const bundle = data as DiscoveryBundle;
  for (const key of Object.keys(bundle)) {
    if (!KNOWN_BUNDLE_FIELDS.has(key)) {
      diagnostics.push(diag("BUNDLE_UNKNOWN_FIELD", "warning", `Unknown top-level field "${key}" was ignored but is not covered by the v1 schema.`));
    }
  }
  if (bundle.createdAt && Number.isNaN(Date.parse(bundle.createdAt))) {
    diagnostics.push(diag("BUNDLE_INVALID_CREATED_AT", "warning", `createdAt "${bundle.createdAt}" is not a valid date-time.`));
  }

  const resourceIds = new Set<string>();
  const evidenceIds = new Set<string>();
  const coverageIds = new Map<string, BundleCoverage>();
  let integrityFailure = false;

  for (const resource of bundle.resources) {
    if (resourceIds.has(resource.id)) {
      diagnostics.push(diag("BUNDLE_DUPLICATE_RESOURCE_ID", "error", `Resource id "${resource.id}" appears more than once.`, { status: "BLOCKED" }));
      integrityFailure = true;
    }
    resourceIds.add(resource.id);
    if (isSensitiveUrl(resource.sourceUrl) || isSensitiveUrl(resource.pageUrl)) {
      diagnostics.push(
        diag("BUNDLE_SENSITIVE_URL", "warning", `Resource "${resource.id}" contains a URL with credentials or a sensitive query parameter. Its URL is not copied into generated calendars.`, {
          sourcePath: `resources/${resource.id}`,
        }),
      );
    }
  }
  for (const evidence of bundle.evidence) {
    if (evidenceIds.has(evidence.id)) {
      diagnostics.push(diag("BUNDLE_DUPLICATE_EVIDENCE_ID", "error", `Evidence id "${evidence.id}" appears more than once.`, { status: "BLOCKED" }));
      integrityFailure = true;
    }
    evidenceIds.add(evidence.id);
    if (!resourceIds.has(evidence.resourceId)) {
      diagnostics.push(diag("BUNDLE_ORPHAN_EVIDENCE", "error", `Evidence "${evidence.id}" references unknown resource "${evidence.resourceId}".`, { status: "BLOCKED" }));
      integrityFailure = true;
    }
  }
  for (const coverage of bundle.coverage) {
    coverageIds.set(coverage.id, coverage);
    if (!resourceIds.has(coverage.resourceId)) {
      diagnostics.push(diag("BUNDLE_ORPHAN_COVERAGE", "error", `Coverage "${coverage.id}" references unknown resource "${coverage.resourceId}".`, { status: "BLOCKED" }));
      integrityFailure = true;
    }
  }
  for (const resource of bundle.resources) {
    if (!coverageIds.has(resource.coverageId)) {
      diagnostics.push(diag("BUNDLE_MISSING_COVERAGE", "error", `Resource "${resource.id}" references missing coverage "${resource.coverageId}".`, { status: "BLOCKED" }));
      integrityFailure = true;
    }
  }
  for (const candidate of bundle.eventCandidates) {
    if (!resourceIds.has(candidate.resourceId)) {
      diagnostics.push(diag("BUNDLE_ORPHAN_CANDIDATE", "error", `Candidate "${candidate.id}" references unknown resource "${candidate.resourceId}".`, { status: "BLOCKED" }));
      integrityFailure = true;
    }
    if (!evidenceIds.has(candidate.evidenceId)) {
      diagnostics.push(diag("BUNDLE_MISSING_EVIDENCE", "error", `Candidate "${candidate.id}" references missing evidence "${candidate.evidenceId}".`, { status: "BLOCKED" }));
      integrityFailure = true;
    }
  }
  for (const original of bundle.originals) {
    if (!resourceIds.has(original.resourceId)) {
      diagnostics.push(diag("BUNDLE_ORPHAN_ORIGINAL", "error", `Original "${original.id}" references unknown resource "${original.resourceId}".`, { status: "BLOCKED" }));
      integrityFailure = true;
      continue;
    }
    const bytes = decodeBase64(original.data);
    if (!bytes) {
      diagnostics.push(diag("BUNDLE_ORIGINAL_INVALID_BASE64", "error", `Original "${original.id}" is not valid base64.`, { status: "BLOCKED" }));
      integrityFailure = true;
      continue;
    }
    const sha = sha256Hex(bytes);
    if (sha !== original.sha256) {
      diagnostics.push(
        diag("BUNDLE_ORIGINAL_HASH_MISMATCH", "error", `Original "${original.id}" content hash does not match its recorded SHA-256.`, {
          originalValue: original.sha256,
          transformedValue: sha,
          status: "BLOCKED",
        }),
      );
      integrityFailure = true;
    }
    if (bytes.byteLength !== original.size) {
      diagnostics.push(diag("BUNDLE_ORIGINAL_SIZE_MISMATCH", "warning", `Original "${original.id}" size differs from its recorded size.`));
    }
  }

  if (integrityFailure) {
    return {
      ok: false,
      status: "BLOCKED",
      schema: schemaName,
      generator: bundle.generator,
      createdAt: bundle.createdAt,
      counts: {
        resources: bundle.resources.length,
        eventCandidates: bundle.eventCandidates.length,
        evidence: bundle.evidence.length,
        coverage: bundle.coverage.length,
        originals: bundle.originals.length,
      },
      resources: [],
      candidates: [],
      diagnostics,
    };
  }

  const unreadResources = bundle.resources.filter((resource) => resource.contentAccess === "not-read" || resource.contentAccess === "awaiting-permission" || resource.contentAccess === "inaccessible" || resource.contentAccess === "error");
  if (unreadResources.length > 0) {
    diagnostics.push(
      diag("BUNDLE_UNREAD_RESOURCES", "info", `${unreadResources.length} resource(s) have no accessible content; their calendar data is not part of this import.`, {
        status: "PRESERVED",
      }),
    );
  }

  const resourceSummaries = bundle.resources.map((resource) => ({
    id: resource.id,
    resourceType: resource.resourceType,
    title: resource.title,
    contentAccess: resource.contentAccess,
    detectionMethod: resource.detectionMethod,
    coverageScope: coverageIds.get(resource.coverageId)?.scope,
    sensitiveUrl: isSensitiveUrl(resource.sourceUrl) || isSensitiveUrl(resource.pageUrl) || Boolean(resource.sensitiveUrl),
  }));
  const candidateSummaries = bundle.eventCandidates.map((candidate) => ({
    id: candidate.id,
    title: candidate.title,
    uid: candidate.uid,
    timeSemantics: candidate.timeSemantics,
    start: candidate.start?.value,
    end: candidate.end?.value,
    status: candidate.status,
  }));

  const generateIcs = options.generateIcs ?? true;
  if (!generateIcs) {
    const counts = totalCount(diagnostics);
    const status: ConversionStatus = counts.error > 0 ? "BLOCKED" : counts.warning > 0 ? "PRESERVED" : "NORMALIZED";
    return {
      ok: counts.error === 0,
      status,
      schema: schemaName,
      generator: bundle.generator,
      createdAt: bundle.createdAt,
      counts: {
        resources: bundle.resources.length,
        eventCandidates: bundle.eventCandidates.length,
        evidence: bundle.evidence.length,
        coverage: bundle.coverage.length,
        originals: bundle.originals.length,
      },
      resources: resourceSummaries,
      candidates: candidateSummaries,
      diagnostics,
    };
  }

  const dtstamp = (options.dtstamp ?? new Date().toISOString()).replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const excluded: ExcludedCandidate[] = [];
  const included: string[] = [];
  let partialLosses = 0;
  const events: JCalProperty[][] = [];
  const seenUids = new Map<string, string>();
  for (const candidate of bundle.eventCandidates) {
    if (!candidate.start) {
      excluded.push({ id: candidate.id, code: "MISSING_START", reason: "Candidate has no start time." });
      diagnostics.push(diag("BUNDLE_CANDIDATE_EXCLUDED", "warning", `Candidate "${candidate.id}" excluded from ICS: no start time.`, { status: "LOSSY" }));
      continue;
    }
    const start = convertBundleTime(candidate.start, candidate.timeSemantics, "start");
    if (!start.ok) {
      excluded.push({ id: candidate.id, code: "UNSAFE_START", reason: start.reason });
      diagnostics.push(diag("BUNDLE_CANDIDATE_EXCLUDED", "warning", `Candidate "${candidate.id}" excluded from ICS: ${start.reason}`, { status: "LOSSY" }));
      continue;
    }
    let end: IcsTime | undefined;
    if (candidate.end) {
      const parsedEnd = convertBundleTime(candidate.end, candidate.timeSemantics, "end");
      if (!parsedEnd.ok) {
        partialLosses += 1;
        diagnostics.push(
          diag("BUNDLE_END_EXCLUDED", "warning", `Candidate "${candidate.id}" keeps DTSTART but its end time was excluded: ${parsedEnd.reason}`, {
            status: "LOSSY",
          }),
        );
      } else if (start.time.kind === "date" && parsedEnd.time.kind === "date" && parsedEnd.time.value <= start.time.value) {
        partialLosses += 1;
        diagnostics.push(
          diag("BUNDLE_END_NOT_AFTER_START", "warning", `Candidate "${candidate.id}" end date is not after its start date; end time was excluded.`, {
            status: "LOSSY",
          }),
        );
      } else {
        end = parsedEnd.time;
      }
    }
    const uid = candidate.uid ?? candidate.id;
    if (!candidate.recurrenceId) {
      const existing = seenUids.get(uid);
      if (existing) {
        excluded.push({ id: candidate.id, code: "DUPLICATE_UID", reason: `UID "${uid}" duplicates candidate "${existing}".` });
        diagnostics.push(diag("BUNDLE_DUPLICATE_UID", "error", `Candidate "${candidate.id}" excluded from ICS: UID "${uid}" is already used.`, { status: "LOSSY" }));
        continue;
      }
      seenUids.set(uid, candidate.id);
    }

    const properties: JCalProperty[] = [
      ["uid", {}, "text", uid],
      ["dtstamp", {}, "date-time", `${dtstamp.slice(0, 4)}-${dtstamp.slice(4, 6)}-${dtstamp.slice(6, 8)}T${dtstamp.slice(9, 11)}:${dtstamp.slice(11, 13)}:${dtstamp.slice(13, 15)}Z`],
      timeProperty("dtstart", start.time),
    ];
    if (end) properties.push(timeProperty("dtend", end));
    if (candidate.title !== undefined) properties.push(["summary", {}, "text", candidate.title]);
    if (candidate.recurrenceId) properties.push(["recurrence-id", {}, "date-time", candidate.recurrenceId]);
    if (candidate.status === "cancelled") properties.push(["status", {}, "text", "CANCELLED"]);
    else if (candidate.status !== "confirmed") properties.push(["x-purqiek-status", {}, "text", candidate.status]);
    properties.push(["x-purqiek-generated", {}, "text", "1"]);
    properties.push(["x-purqiek-resource", {}, "text", candidate.resourceId]);
    properties.push(["x-purqiek-evidence", {}, "text", candidate.evidenceId]);
    if (candidate.start.timezone) properties.push(["x-purqiek-source-tzid", {}, "text", candidate.start.timezone]);
    events.push(properties);
    included.push(candidate.id);
  }

  const jcal = [
    "vcalendar",
    [
      ["version", {}, "text", "2.0"],
      ["prodid", {}, "text", PRODID],
      ["calscale", {}, "text", "GREGORIAN"],
      ["x-purqiek-bundle", {}, "text", DISCOVERY_SCHEMA],
      ["x-purqiek-generator", {}, "text", `${bundle.generator.name} ${bundle.generator.version}`],
    ],
    ...events.map((properties) => ["vevent", properties] as [string, JCalProperty[]]),
  ] as [string, JCalProperty[], ...[string, JCalProperty[]][]];

  const composed = jcalToIcs([jcal]);
  diagnostics.push(...composed.diagnostics);
  const icsText = composed.text;
  const bytes = new TextEncoder().encode(icsText);

  const counts = totalCount(diagnostics);
  const status: ConversionStatus = counts.error > 0 ? "BLOCKED" : excluded.length > 0 || partialLosses > 0 ? "LOSSY" : counts.warning > 0 ? "PRESERVED" : "NORMALIZED";

  return {
    ok: counts.error === 0,
    status,
    schema: schemaName,
    generator: bundle.generator,
    createdAt: bundle.createdAt,
    counts: {
      resources: bundle.resources.length,
      eventCandidates: bundle.eventCandidates.length,
      evidence: bundle.evidence.length,
      coverage: bundle.coverage.length,
      originals: bundle.originals.length,
    },
    resources: resourceSummaries,
    candidates: candidateSummaries,
    diagnostics,
    ics: {
      text: icsText,
      sha256: sha256Hex(bytes),
      bytes: bytes.byteLength,
      eventCount: events.length,
      included,
      excluded,
    },
  };
}
