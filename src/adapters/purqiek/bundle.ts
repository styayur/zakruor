import { readJson } from "../jcal/json.js";
import { Ajv2020 } from "ajv/dist/2020.js";
import * as addFormatsModule from "ajv-formats";
import schema from "../../../schemas/purqiek-discovery-1.schema.json" with { type: "json" };
import { diag, type ConversionStatus, type Diagnostic } from "../../diagnostics/diagnostics.js";
import { sha256Hex } from "../../document/sha256.js";
import { parseContentLine, parseRaw, getProperty } from "../../document/raw.js";
import { validateCalendar } from "../../validation/validate.js";
import { parseTime, utcInstantKey } from "../../domain/time.js";
import { jcalToIcs, rawToJcal, propertyToJcal, type JCalComponent, type JCalProperty } from "../jcal/jcal.js";
import { PRODID } from "../../version.js";

export const DISCOVERY_SCHEMA = "purqiek-discovery/1";

const CREDENTIAL = /(?:^|[^a-z0-9])(?:access[_-]?token|refresh[_-]?token|auth[_-]?token|token|key|api[_-]?key|sig(?:nature)?|auth|password|passwd|secret|private|session(?:id)?|jwt|code|id[_-]?token|authorization|client[_-]?secret|x-(?:amz|goog)-(?:signature|credential|security-token))["']?\s*[:=]/i;

function sensitive(value?: string): boolean {
  if (!value) return false;
  let plain = value;
  for (let i = 0; i < 4 && /%[\da-f]{2}/i.test(plain); i++) {
    try { plain = decodeURIComponent(plain); } catch { return true; }
  }
  return CREDENTIAL.test(plain) || /\beyJ[\w-]+\.[\w-]+\.[\w-]+|\bbearer\s+\S+/i.test(plain) || /\/\/[^/?#\s]*@|(?:https?|webcal):\/\/\S*#|%[\da-f]{2}/i.test(plain);
}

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
  fields?: Record<string, unknown>;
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
  dateWindow?: { start?: string; end?: string };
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
  excluded?: ExcludedCandidate[];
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
  allowLossy?: boolean;
  dtstamp?: string;
  maxBytes?: number;
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
const addFormats = (addFormatsModule as unknown as { default: (ajv: unknown) => unknown }).default;
addFormats(ajv);
const validateBundleSchema = ajv.compile(schema as object);

function isSensitiveUrl(url: string | undefined): boolean {
  if (!url) return false;
  return sensitive(url);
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
  if ((time.timezone !== undefined && semantics !== "zoned") ||
      (time.offset !== undefined && (semantics !== "offset" || !/^[-+]\d{2}:\d{2}$/.test(time.offset) || !time.value.endsWith(time.offset)))) {
    return { ok: false, reason: "Time metadata and declared semantics disagree." };
  }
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
    const utc = parsed.time && utcInstantKey(parsed.time);
    if (!utc) return { ok: false, reason: "Offset instant is outside the supported range." };
    return { ok: true, time: { type: "date-time", value: utc, kind: "offset" } };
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
  const params: Record<string, string> = {};
  if (time.tzid) params.tzid = time.tzid;
  return [name, params, time.type, toJcalDateValue(time.value)];
}

function decodeBase64(data: string): Uint8Array | null {
  try {
    const binary = globalThis.atob(data);
    if (globalThis.btoa(binary) !== data) return null;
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
  let text: string;
  try { text = typeof input === "string" ? input : JSON.stringify(input); }
  catch { return blockedResult(null, [diag("BUNDLE_INVALID_JSON", "error", "The bundle is not serializable.")]); }
  if (!text || !Number.isSafeInteger(maxBytes) || text.length > maxBytes || new TextEncoder().encode(text).byteLength > maxBytes) {
    diagnostics.push(diag("BUNDLE_SIZE_LIMIT", "error", `Bundle exceeds the ${maxBytes} byte limit.`, { status: "BLOCKED" }));
    return blockedResult(null, diagnostics);
  }

  let data: unknown;
  try {
    data = readJson(text, 16, 8_000_000);
  } catch (error) {
    diagnostics.push(diag("BUNDLE_INVALID_JSON", "error", "Bundle is not valid JSON.", { status: "BLOCKED" }));
    return blockedResult(null, diagnostics);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    diagnostics.push(diag("BUNDLE_NOT_OBJECT", "error", "Bundle must be a JSON object.", { status: "BLOCKED" }));
    return blockedResult(null, diagnostics);
  }

  const declaredSchema = (data as { schema?: unknown }).schema;
  const schemaName = typeof declaredSchema === "string" && /^purqiek-discovery\/[0-9]+$/.test(declaredSchema) ? declaredSchema : null;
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
  function unknown(record: object, known: object, path: string) {
    for (const key of Object.keys(record)) {
      if (!Object.hasOwn(known, key)) diagnostics.push(diag("BUNDLE_UNKNOWN_FIELD", "warning",
        "Unrecognized field omitted from projection.", { sourcePath: path + "/" + (sensitive(key) ? "[redacted]" : key.slice(0, 80)), status: "LOSSY" }));
    }
  }
  unknown(bundle, schema.properties, "");
  unknown(bundle.generator, schema.properties.generator.properties, "/generator");
  const generator = { name: bundle.generator.name, version: bundle.generator.version };
  const defs = schema.$defs;
  const groups = [
    [bundle.resources, defs.resource], [bundle.eventCandidates, defs.eventCandidate], [bundle.originals, defs.original],
    [bundle.evidence, defs.evidence], [bundle.coverage, defs.coverage], [bundle.warnings ?? [], defs.warning],
  ] as const;
  for (const [group, definition] of groups) {
    for (const item of group) unknown(item, definition.properties, definition === defs.warning ? "warning" : ("id" in item ? item.id : "record"));
  }
  for (const item of bundle.coverage) {
    if (item.dateWindow) unknown(item.dateWindow, defs.coverage.properties.dateWindow.properties, item.id + "/dateWindow");
  }
  for (const item of bundle.eventCandidates) {
    for (const time of [item.start, item.end]) if (time) unknown(time, defs.timeValue.properties, item.id);
    if (item.fields) unknown(item.fields, { icalProperties: true, vtimezone: true, location: true, description: true, url: true, organizer: true }, item.id);
  }
  if (bundle.createdAt && Number.isNaN(Date.parse(bundle.createdAt))) {
    diagnostics.push(diag("BUNDLE_INVALID_CREATED_AT", "warning", `createdAt "${bundle.createdAt}" is not a valid date-time.`));
  }

  const resourceIds = new Set<string>();
  const evidenceIds = new Set<string>();
  const coverageIds = new Map<string, BundleCoverage>();
  let integrityFailure = false;
  const zoneSources = new Map<string, Map<string, JCalComponent>>();
  function failure(code: string, id: string) {
    integrityFailure = true;
    diagnostics.push(diag(code, "error", "Bundle integrity violation.", { sourcePath: id, status: "BLOCKED" }));
  }
  const candidates = new Map(bundle.eventCandidates.map(c => [c.id, c]));
  const evidenceMap = new Map(bundle.evidence.map(e => [e.id, e]));
  const resources = new Map(bundle.resources.map(r => [r.id, r]));
  for (const [kind, group] of [["CANDIDATE", bundle.eventCandidates], ["COVERAGE", bundle.coverage], ["ORIGINAL", bundle.originals]] as const) {
    const seen = new Set<string>();
    for (const item of group) {
      if (seen.has(item.id)) failure("BUNDLE_DUPLICATE_" + kind + "_ID", item.id);
      seen.add(item.id);
    }
  }
  for (const warning of bundle.warnings ?? []) {
    if (warning.resourceId && !resources.has(warning.resourceId)) failure("BUNDLE_ORPHAN_WARNING", warning.resourceId);
  }
  if (sensitive(bundle.generator.name)) return blockedResult(schemaName, [diag("BUNDLE_SENSITIVE_FIELD", "error", "Unsafe generator metadata.")]);
  for (const item of bundle.eventCandidates) {
    const ev = evidenceMap.get(item.evidenceId);
    if (ev && (ev.resourceId !== item.resourceId || (ev.candidateId && ev.candidateId !== item.id))) failure("BUNDLE_EVIDENCE_MISMATCH", item.id);
    if ([item.uid, item.title, item.recurrenceId, item.start?.value, item.end?.value, item.start?.timezone, item.end?.timezone,
      JSON.stringify(item.fields ?? {})].some(sensitive)) failure("BUNDLE_SENSITIVE_FIELD", item.id);
    if (item.start && !convertBundleTime(item.start, item.timeSemantics, "start").ok) {
      diagnostics.push(diag("BUNDLE_TIME_MISMATCH", "warning", "Invalid time semantics.", { sourcePath: item.id }));
    }
  }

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
    if (evidence.candidateId) {
      const candidate = candidates.get(evidence.candidateId);
      if (!candidate || candidate.resourceId !== evidence.resourceId || candidate.evidenceId !== evidence.id) failure("BUNDLE_ORPHAN_EVIDENCE_CANDIDATE", evidence.id);
    }
    if ([evidence.pageUrl, evidence.textSnippet, evidence.selector, evidence.jsonPath].some(sensitive)) {
      diagnostics.push(diag("BUNDLE_SENSITIVE_URL", "warning", "Sensitive evidence withheld.", { sourcePath: evidence.id }));
    }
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
    if (resources.get(coverage.resourceId)?.coverageId !== coverage.id) failure("BUNDLE_COVERAGE_MISMATCH", coverage.id);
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
  const itemNeedsZone = new Set(bundle.eventCandidates.filter(c => c.timeSemantics === "zoned").map(c => c.resourceId));
  function addZone(resourceId: string, id: string, zone: import("../../document/raw.js").RawComponent) {
    const allowed = new Set(["TZID", "DTSTART", "TZOFFSETFROM", "TZOFFSETTO", "TZNAME", "RDATE", "RRULE"]);
    if (zone.components.some(c => !["STANDARD", "DAYLIGHT"].includes(c.name) || c.components.length)) return;
    if ([zone, ...zone.components].some(c => c.properties.some(p => !allowed.has(p.name) || sensitive(p.raw)))) return;
    const [result] = rawToJcal([{ name: "VCALENDAR", line: 1, components: [zone], properties: [] }]);
    const value = result?.[2][0];
    if (!value) return;
    const zones = zoneSources.get(resourceId) ?? new Map<string, JCalComponent>();
    if (zones.has(id) && JSON.stringify(zones.get(id)) !== JSON.stringify(value)) failure("BUNDLE_ZONE_CONFLICT", resourceId);
    zones.set(id, value);
    zoneSources.set(resourceId, zones);
  }
  for (const candidate of bundle.eventCandidates) {
    const value = candidate.fields?.vtimezone;
    const id = candidate.start?.timezone;
    if (!id || typeof value !== "string" || value.length > 32768) continue;
    const raw = parseRaw("BEGIN:VCALENDAR\r\n" + value + "\r\nEND:VCALENDAR\r\n");
    const zone = raw.document?.components[0]?.components[0];
    if (zone?.name === "VTIMEZONE" && getProperty(zone, "TZID")?.value === id && !raw.diagnostics.length) addZone(candidate.resourceId, id, zone);
  }
  const originalHashes = new Map<string, Set<string>>();
  for (const original of bundle.originals) {
    const hashes = originalHashes.get(original.resourceId) ?? new Set<string>();
    hashes.add(original.sha256);
    originalHashes.set(original.resourceId, hashes);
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
      failure("BUNDLE_ORIGINAL_SIZE_MISMATCH", original.id);
    }
    const resource = resources.get(original.resourceId)!;
    if (resource.sha256 === original.sha256 && resource.size !== undefined && resource.size !== bytes.length) failure("BUNDLE_RESOURCE_SIZE_MISMATCH", resource.id);
    if (resource.sha256 === original.sha256 && itemNeedsZone.has(resource.id)) {
      const decoded = parseRaw(bytes);
      if (decoded.document && !decoded.diagnostics.some(d => d.status === "LOSSY" || d.severity === "error")) {
        for (const calendar of decoded.document.components) {
          for (const zone of calendar.components.filter(c => c.name === "VTIMEZONE")) {
            const id = getProperty(zone, "TZID")?.value;
            if (id) addZone(resource.id, id, zone);
          }
        }
      }
    }
  }
  for (const resource of resources.values()) {
    const hashes = originalHashes.get(resource.id);
    if (hashes && resource.sha256 && !hashes.has(resource.sha256)) failure("BUNDLE_RESOURCE_HASH_MISMATCH", resource.id);
  }

  if (integrityFailure) {
    return {
      ok: false,
      status: "BLOCKED",
      schema: schemaName,
      generator,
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
    title: sensitive(resource.title) ? undefined : resource.title,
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
      generator,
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
  const usedZones = new Map<string, JCalComponent>();
  if (!/^\d{8}T\d{6}Z$/.test(dtstamp) || !parseTime(dtstamp).ok) {
    return blockedResult(schemaName, [diag("BUNDLE_DTSTAMP", "error", "Expected a UTC generation timestamp.")]);
  }
  const events: JCalProperty[][] = [];
  const seenUids = new Map<string, string>();
  const owners = new Map<string, string>();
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
    function exclude(code: string, reason: string) {
      excluded.push({ id: candidate.id, code, reason });
      diagnostics.push(diag(code, "warning", reason, { status: "LOSSY", sourcePath: candidate.id }));
    }
    const zoneId = start.time.tzid;
    const zone = zoneId && zoneSources.get(candidate.resourceId)?.get(zoneId);
    if (zoneId && (!zone || (usedZones.has(zoneId) && JSON.stringify(usedZones.get(zoneId)) !== JSON.stringify(zone)))) {
      exclude("BUNDLE_TIMEZONE_UNAVAILABLE", "Matching, unambiguous VTIMEZONE is required.");
      continue;
    }
    let end: IcsTime | undefined;
    if (candidate.end) {
      const result = convertBundleTime(candidate.end, candidate.timeSemantics, "end");
      if (!result.ok || result.time.tzid !== zoneId || result.time.value <= start.time.value) {
        exclude("BUNDLE_UNSAFE_END", "Inconsistent or non-positive event interval.");
        continue;
      }
      end = result.time;
    }
    const uid = candidate.uid?.trim() ? candidate.uid : candidate.id;
    const recurrence = candidate.recurrenceId === undefined ? undefined : convertBundleTime(
      { kind: start.time.type, value: candidate.recurrenceId, timezone: zoneId }, candidate.timeSemantics, "recurrenceId",
    );
    if (recurrence && (!candidate.uid?.trim() || !recurrence.ok)) {
      exclude("BUNDLE_UNSAFE_RECURRENCE_ID", "A recurrence instance requires the original UID and a compatible DTSTART.");
      continue;
    }
    const identity = JSON.stringify([uid, recurrence?.time.value ?? ""]);
    const owner = JSON.stringify([candidate.resourceId, start.time.kind, zoneId]);
    if (owners.has(uid) && owners.get(uid) !== owner) {
      exclude("BUNDLE_UID_SCOPE_CONFLICT", "UID has a different calendar or time basis.");
      continue;
    }
    if (seenUids.has(identity)) {
      exclude("BUNDLE_DUPLICATE_UID", "UID and recurrence instance already present in the projection.");
      continue;
    }
    const properties: JCalProperty[] = [
      ["uid", {}, "text", uid],
      ["dtstamp", {}, "date-time", toJcalDateValue(dtstamp)],
      timeProperty("dtstart", start.time),
    ];
    if (end) properties.push(timeProperty("dtend", end));
    if (candidate.title !== undefined) properties.push(["summary", {}, "text", candidate.title]);
    if (recurrence) properties.push(timeProperty("recurrence-id", recurrence.time));
    const fields = candidate.fields ?? {};
    const extra = fields.icalProperties ?? [];
    try {
      if (!Array.isArray(extra) || extra.length > 256) throw new Error();
      for (const line of extra) {
        if (typeof line !== "string" || /[\r\n]/.test(line) || line.length > 32768) throw new Error();
        const prop = parseContentLine(line);
        if (!prop || !["DURATION", "RRULE", "RDATE", "EXDATE", "ATTENDEE", "ORGANIZER", "LOCATION", "DESCRIPTION", "URL", "STATUS"].includes(prop.name)) throw new Error();
        // A UTC DTSTART can fall on a different calendar date than the offset wall time.
        if (start.time.kind === "offset" && ["RRULE", "RDATE", "EXDATE"].includes(prop.name)) {
          throw new Error("Cannot project an offset recurrence set to UTC.");
        }
        if (prop.name === "STATUS" && (prop.value !== "TENTATIVE" || candidate.status !== "unknown")) throw new Error();
        properties.push(propertyToJcal({ ...prop, raw: line, line: 1 }));
      }
      for (const name of ["location", "description", "url", "organizer"]) {
        const value = fields[name];
        if (value === undefined) continue;
        if (typeof value !== "string" || value.length > 32768 || properties.some(p => p[0] === name)) throw new Error();
        if (name === "organizer" && !/^mailto:/i.test(value)) properties.push(["x-purqiek-organizer", {}, "unknown", value]);
        else properties.push([name, {}, name === "url" ? "uri" : name === "organizer" ? "cal-address" : "text", value]);
      }
    } catch {
      exclude("BUNDLE_UNSAFE_FIELDS", "Unsupported calendar fields or invalid parameter encoding.");
      continue;
    }
    if (candidate.warnings.some(w => /invalid|unsupported|unparsed|duplicate|truncated|redacted|partial-|missing-vtimezone/i.test(w))) {
      exclude("BUNDLE_UNSAFE_CANDIDATE", "The detector reported unsafe or incomplete calendar properties.");
      continue;
    }
    if (zoneId && zone) usedZones.set(zoneId, zone);
    owners.set(uid, owner);
    seenUids.set(identity, candidate.id);
    if (candidate.status === "cancelled") properties.push(["status", {}, "text", "CANCELLED"]);
    else if (candidate.status === "confirmed") properties.push(["status", {}, "text", "CONFIRMED"]);
    else properties.push(["x-purqiek-status", {}, "text", candidate.status]);
    properties.push(["x-purqiek-generated", {}, "unknown", "1"]);
    properties.push(["x-purqiek-resource", {}, "unknown", candidate.resourceId]);
    properties.push(["x-purqiek-evidence", {}, "unknown", candidate.evidenceId]);
    if (candidate.start.timezone) properties.push(["x-purqiek-source-tzid", {}, "text", candidate.start.timezone]);
    events.push(properties);
    included.push(candidate.id);
  }

  const jcal: JCalComponent = [
    "vcalendar",
    [
      ["version", {}, "text", "2.0"],
      ["prodid", {}, "text", PRODID],
      ["calscale", {}, "text", "GREGORIAN"],
      ["x-purqiek-bundle", {}, "unknown", DISCOVERY_SCHEMA],
      ["x-purqiek-generator", {}, "text", `${bundle.generator.name} ${bundle.generator.version}`],
    ],
    [...usedZones.values(), ...events.map((properties): JCalComponent => ["vevent", properties, []])],
  ];

  const composed = jcalToIcs([jcal]);
  diagnostics.push(...composed.diagnostics);
  const icsText = composed.text;
  const bytes = new TextEncoder().encode(icsText);

  const checked = validateCalendar(icsText);
  if (!checked.valid || checked.diagnostics.some(d => d.status === "BLOCKED")) {
    diagnostics.push(...checked.diagnostics);
    diagnostics.push(diag("BUNDLE_VERIFICATION_FAILED", "error", "No validated iCalendar can be generated.", { status: "BLOCKED" }));
  }
  const lossy = excluded.length > 0 || diagnostics.some(d => d.status === "LOSSY");
  if (lossy && options.allowLossy !== true) {
    diagnostics.push(diag("BUNDLE_LOSSY_BLOCKED", "error", "Review exclusions before setting allowLossy=true.", { status: "BLOCKED" }));
  }
  if (lossy && options.allowLossy === true) diagnostics.push(diag("LOSSY_AUTHORIZED", "info",
    "allowLossy=true for bundle SHA-256 " + sha256Hex(new TextEncoder().encode(text)), { status: "LOSSY" }));
  const counts = totalCount(diagnostics);
  const status: ConversionStatus = counts.error > 0 ? "BLOCKED" : lossy ? "LOSSY" : counts.warning > 0 ? "PRESERVED" : "NORMALIZED";

  return {
    ok: counts.error === 0,
    status,
    schema: schemaName,
    generator,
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
    excluded,
    ics: counts.error > 0 ? undefined : {
      text: icsText,
      sha256: sha256Hex(bytes),
      bytes: bytes.byteLength,
      eventCount: events.length,
      included,
      excluded,
    },
  };
}
